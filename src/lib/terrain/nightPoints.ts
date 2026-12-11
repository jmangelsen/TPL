/**
 * Procedural night lights. Spacing is real meters along the road, deterministic,
 * and coarser when the camera is zoomed out. Black Marble radiance, sampled by
 * the map layer, decides which of those lamps stay bright.
 */

import { MARBLE_FLOOR } from './blackMarble';

/** Instanced lamps per z13 tile. Sized for a discrete GPU at 50 fps; software GL is slower. */
export const LIGHTS_PER_TILE = 4000;
export const POINT_LIGHT_MIN_ZOOM = 10;

export interface NightPoint {
  lng: number;
  lat: number;
  core: [number, number, number, number];
  halo: [number, number, number, number];
  corePx: number;
  haloPx: number;
  /** Lower is kept first when a tile runs out of budget. */
  priority: number;
  minZoom: number;
}

export type LampRole = 'arterial' | 'collector' | 'residential' | 'downtown' | 'industrial' | 'campus';

export function pointLightsOn(zoom: number, night: number, on: boolean): boolean {
  return on && night > 0.35 && zoom >= POINT_LIGHT_MIN_ZOOM;
}

/** Fewer lamps per tile when the view covers more ground. */
export function lightsPerTile(zoom: number): number {
  if (zoom < 11) return 1800;
  if (zoom < 12.5) return LIGHTS_PER_TILE;
  return 5000;
}

export function tileKey(lng: number, lat: number, z = 13): string {
  const n = 2 ** z;
  const x = Math.floor(((lng + 180) / 360) * n);
  const latR = (lat * Math.PI) / 180;
  const y = Math.floor(((1 - Math.log(Math.tan(latR) + 1 / Math.cos(latR)) / Math.PI) / 2) * n);
  return `${z}/${Math.max(0, Math.min(n - 1, x))}/${Math.max(0, Math.min(n - 1, y))}`;
}

function metersBetween(a: [number, number], b: [number, number]): number {
  const lat = ((a[1] + b[1]) / 2) * Math.PI / 180;
  const dx = (b[0] - a[0]) * 111320 * Math.cos(lat);
  const dy = (b[1] - a[1]) * 110540;
  return Math.hypot(dx, dy);
}

export interface LineBounds {
  west: number;
  east: number;
  south: number;
  north: number;
}

/** Points along a polyline. The phase comes from the first coordinate. */
export function pointsAlongLine(
  coords: [number, number][],
  spacingM: number,
  bounds?: LineBounds,
): [number, number][] {
  if (coords.length < 2 || spacingM <= 0) return [];
  const seed = Math.abs(Math.sin(coords[0][0] * 12.9898 + coords[0][1] * 78.233) * 43758.5453);
  const phase = (seed - Math.floor(seed)) * spacingM;
  const out: [number, number][] = [];
  let carry = phase;
  for (let i = 1; i < coords.length; i++) {
    const a = coords[i - 1];
    const b = coords[i];
    const dist = metersBetween(a, b);
    if (dist < 1) continue;
    let walked = carry;
    while (walked <= dist) {
      const t = walked / dist;
      const lng = a[0] + (b[0] - a[0]) * t;
      const lat = a[1] + (b[1] - a[1]) * t;
      walked += spacingM;
      if (bounds && (lng < bounds.west || lng > bounds.east || lat < bounds.south || lat > bounds.north)) continue;
      out.push([lng, lat]);
      if (out.length >= 2000) return out;
    }
    carry = walked - dist;
  }
  return out;
}

export type RoadKind = 'motorway' | 'primary' | 'secondary' | 'tertiary' | 'residential' | 'service';

export function roadKind(cls: string): RoadKind | null {
  if (cls === 'motorway' || cls === 'trunk') return 'motorway';
  if (cls === 'primary') return 'primary';
  if (cls === 'secondary') return 'secondary';
  if (cls === 'tertiary') return 'tertiary';
  if (cls === 'residential' || cls === 'living_street' || cls === 'minor') return 'residential';
  if (cls === 'service') return 'service';
  return null;
}

/** Full meter spacing from zoom 11.5. Zoom 10 is about three times coarser. */
export function lodScale(zoom: number): number {
  if (zoom >= 11.5) return 1;
  if (zoom <= 10) return 3;
  return 1 + ((11.5 - zoom) / 1.5) * 2;
}

const ROADS: Record<RoadKind, {
  minZoom: number;
  meters: number;
  role: LampRole;
  priority: number;
}> = {
  motorway: { minZoom: 10, meters: 25, role: 'arterial', priority: 0 },
  primary: { minZoom: 10, meters: 25, role: 'arterial', priority: 0 },
  secondary: { minZoom: 10, meters: 25, role: 'arterial', priority: 2 },
  tertiary: { minZoom: 11, meters: 32, role: 'collector', priority: 5 },
  residential: { minZoom: 11, meters: 36, role: 'residential', priority: 7 },
  service: { minZoom: 12, meters: 40, role: 'residential', priority: 9 },
};

/** 0 on the Black Marble black floor, 1 on a clipped city core. */
export function radianceUnitFromLuma(luma: number): number {
  const n = (luma - MARBLE_FLOOR) / (255 - MARBLE_FLOOR);
  return n > 0 ? Math.min(1, n) : 0;
}

/**
 * Settlement signal for lamp density. Empty plains sit near luma 20 and stay at
 * 0. A suburb only a little above that still counts, so the street grid is not
 * erased by the display floor used for the regional drape.
 */
export function cityRadianceFromLuma(luma: number): number {
  const n = (luma - 26) / 160;
  return n > 0 ? Math.min(1, n) : 0;
}

/** Full through zoom 13, so street level keeps its own lamps. */
export function radianceWeight(zoom: number): number {
  if (zoom <= 13) return 1;
  if (zoom >= 14) return 0;
  return 14 - zoom;
}

export function hash01(lng: number, lat: number): number {
  const h = Math.abs(Math.sin(lng * 12.9898 + lat * 78.233) * 43758.5453);
  return h - Math.floor(h);
}

/**
 * Towns (any glow above the floor) keep the full grid. Dark country keeps a
 * thin arterial string and drops residential lamps.
 */
export function keepLamp(lng: number, lat: number, unit: number, zoom: number, priority: number): boolean {
  if (radianceWeight(zoom) < 0.5) return true;
  if (unit >= 0.05) return true;
  if (priority <= 2) return hash01(lng, lat) < 0.15;
  return false;
}

/** Dim in the dark, full on a downtown core, and a steady street lamp up close. */
export function lampGain(unit: number, zoom: number): number {
  const weight = radianceWeight(zoom);
  const town = Math.max(0, Math.min(1, (unit - 0.02) / 0.45));
  const fromRadiance = 0.42 + 0.58 * Math.pow(town, 0.65);
  const upClose = 0.72;
  return upClose * (1 - weight) + fromRadiance * weight;
}

const SODIUM: [number, number, number] = [255, 148, 46];
const LED: [number, number, number] = [255, 236, 214];

function scaleRgb(rgb: [number, number, number], gain: number): [number, number, number] {
  const g = Math.max(0, gain);
  return [
    Math.round(Math.min(255, rgb[0] * g)),
    Math.round(Math.min(255, rgb[1] * g)),
    Math.round(Math.min(255, rgb[2] * g)),
  ];
}

/** Tiny core plus a soft halo. Arterials and downtowns mix in 4000K LED. */
export function styleLamp(
  lng: number,
  lat: number,
  role: LampRole,
  gain: number,
): Pick<NightPoint, 'core' | 'halo' | 'corePx' | 'haloPx'> {
  const pick = hash01(lng * 2.3, lat * 5.1);
  const jitter = 0.82 + hash01(lng * 8.1, lat * 3.7) * 0.36;
  const ledBias = role === 'arterial' || role === 'downtown' || role === 'campus' ? 0.4
    : role === 'industrial' ? 0.55
    : role === 'collector' ? 0.16
    : 0.07;
  const led = pick < ledBias;
  const roleGain = role === 'residential' ? 0.7 : role === 'downtown' || role === 'industrial' ? 1.2 : 1;
  const g = Math.max(0.12, Math.min(1.35, gain * jitter * roleGain));
  const rgb = scaleRgb(led ? LED : SODIUM, Math.min(1, g));
  const coreA = Math.round(Math.min(255, 210 * g));
  const haloA = Math.round(Math.min(88, 46 * g));
  const haloPx = (role === 'downtown' || role === 'industrial' ? 3.6 : role === 'arterial' ? 2.7 : 2.2) * (0.9 + (jitter - 0.82) * 0.4);
  return {
    core: [rgb[0], rgb[1], rgb[2], coreA],
    halo: [rgb[0], Math.round(rgb[1] * 0.72), Math.round(rgb[2] * 0.45), haloA],
    corePx: role === 'residential' ? 1.05 : 1.25,
    haloPx,
  };
}

export function roadLights(
  cls: string,
  coords: [number, number][],
  zoom: number,
  _lat: number,
  radiance: (lng: number, lat: number) => number = () => 0.5,
  bounds?: LineBounds,
): NightPoint[] {
  const kind = roadKind(cls);
  if (!kind) return [];
  const style = ROADS[kind];
  if (zoom < style.minZoom) return [];
  const spacing = style.meters * lodScale(zoom);
  const out: NightPoint[] = [];
  for (const [lng, lat] of pointsAlongLine(coords, spacing, bounds)) {
    const unit = radiance(lng, lat);
    if (!keepLamp(lng, lat, unit, zoom, style.priority)) continue;
    const look = styleLamp(lng, lat, style.role, lampGain(unit, zoom));
    out.push({
      lng,
      lat,
      ...look,
      priority: style.priority,
      minZoom: style.minZoom,
    });
  }
  return out;
}

export function siteLight(
  kind: 'plant' | 'substation' | 'campus' | 'industrial' | 'commercial' | 'building',
  lng: number,
  lat: number,
  zoom: number,
  radiance: (lng: number, lat: number) => number = () => 0.5,
): NightPoint | null {
  const unit = radiance(lng, lat);
  const commercial = kind === 'commercial';
  const built = kind === 'building' || commercial;
  if (built) {
    const priority = commercial ? 4 : 8;
    if (!keepLamp(lng, lat, unit, zoom, priority)) return null;
    const h = hash01(lng, lat);
    const keep = commercial || unit > 0.55 ? 0.6 : 0.2;
    if (h > keep) return null;
  }
  const role: LampRole = kind === 'campus' ? 'campus'
    : kind === 'commercial' ? 'downtown'
    : kind === 'building' ? 'residential'
    : 'industrial';
  const priority = kind === 'building' ? 8 : kind === 'commercial' ? 4 : 3;
  const minZoom = kind === 'building' || kind === 'commercial' ? 12 : 10;
  if (zoom < minZoom) return null;
  const gain = Math.max(kind === 'building' ? 0 : 0.85, lampGain(unit, zoom));
  return {
    lng,
    lat,
    ...styleLamp(lng, lat, role, gain),
    priority,
    minZoom,
  };
}

/** Keep the highest-priority lights when a tile is full. */
export function capByTile(points: NightPoint[], cap = LIGHTS_PER_TILE): NightPoint[] {
  const sorted = points.slice().sort((a, b) => a.priority - b.priority || a.lng - b.lng);
  const counts = new globalThis.Map<string, number>();
  const kept: NightPoint[] = [];
  for (const point of sorted) {
    const key = tileKey(point.lng, point.lat);
    const n = counts.get(key) ?? 0;
    if (n >= cap) continue;
    counts.set(key, n + 1);
    kept.push(point);
  }
  return kept;
}

export function ringCentroid(ring: number[][]): [number, number] | null {
  if (ring.length < 3) return null;
  const closed = ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1];
  const n = closed ? ring.length - 1 : ring.length;
  if (n < 3) return null;
  let x = 0;
  let y = 0;
  for (let i = 0; i < n; i++) {
    x += ring[i][0];
    y += ring[i][1];
  }
  return [x / n, y / n];
}
