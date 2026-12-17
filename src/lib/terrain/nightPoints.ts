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
  /** Extra meters above the ground seat. Stack beacons use the stack height. */
  liftM?: number;
  /** Stay on the footprint. Road lamps are the ones that snap to the asphalt edge. */
  fixed?: boolean;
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

export function groundMeters(aLng: number, aLat: number, bLng: number, bLat: number): number {
  const lat = ((aLat + bLat) / 2) * Math.PI / 180;
  const dx = (bLng - aLng) * 111320 * Math.cos(lat);
  const dy = (bLat - aLat) * 110540;
  return Math.hypot(dx, dy);
}

/** Horizon roads are one zoom coarser than the camera, so a far tile still traces streets. */
export function horizonTileZoom(zoom: number): number {
  if (zoom >= 13) return 12;
  if (zoom >= 11.5) return 11;
  return 10;
}

/** Width of one vector tile at this latitude, in meters. */
export function tileSpanMeters(zoom: number, lat: number): number {
  return (40_075_017 * Math.cos((lat * Math.PI) / 180)) / 2 ** zoom;
}

export interface LampField {
  lng: number;
  lat: number;
  /** Full street grid inside this radius. */
  nearM: number;
  /** Opacity starts falling here (the last tile ring). */
  fullM: number;
  /** Lamps reach zero here. Marble is fully in beyond it. */
  outerM: number;
}

/**
 * How far the lamps reach. `farM` is the ground distance from the camera
 * center to the top of the pitched view. The fade band is about one horizon
 * tile, and never the whole city.
 */
export function lampReach(zoom: number, pitch: number, lat: number, farM: number): LampField {
  const tileM = tileSpanMeters(horizonTileZoom(zoom), lat);
  const cap = pitch >= 65 ? 72_000 : pitch >= 40 ? 48_000 : 26_000;
  const outerM = Math.min(cap, Math.max(12_000, farM > 0 ? farM : cap * 0.7));
  const feather = Math.min(tileM, Math.max(2_800, outerM * 0.22));
  const fullM = Math.max(8_000, outerM - feather);
  const nearM = Math.min(16_000, fullM);
  return { lng: 0, lat, fullM, outerM, nearM };
}

/**
 * 1 beside the camera, a little dimmer with distance, and 0 at the lamp range.
 * The last band is a squared falloff so the tile ring feathers instead of clipping.
 */
export function distanceOpacity(meters: number, fullM: number, outerM: number): number {
  if (outerM <= fullM) return meters >= outerM ? 0 : 1;
  // A light falloff, not a hole. The far band of a pitched city has to stay lit.
  const depth = 1 - 0.08 * Math.min(1, Math.max(0, meters) / outerM);
  if (meters <= fullM) return depth;
  if (meters >= outerM) return 0;
  const t = (meters - fullM) / (outerM - fullM);
  return depth * (1 - t) * (1 - t);
}

/** 1 in the near grid, about 4× coarser at the lamp range. */
export function distanceLod(meters: number, nearM: number, outerM: number): number {
  if (meters <= nearM || outerM <= nearM) return 1;
  if (meters >= outerM) return 4;
  const t = (meters - nearM) / (outerM - nearM);
  return 1 + t * 3;
}

/** 0 where the street grid is full, 1 beyond the lamps, smooth through the feather. */
export function marbleBeyondLamps(meters: number, fullM: number, outerM: number): number {
  if (meters <= fullM) return 0;
  if (meters >= outerM) return 1;
  const t = (meters - fullM) / (outerM - fullM);
  return t * t * (3 - 2 * t);
}

export function lngLatToTile(lng: number, lat: number, z: number): { x: number; y: number; fx: number; fy: number } {
  const n = 2 ** z;
  const gx = ((lng + 180) / 360) * n;
  const latR = (lat * Math.PI) / 180;
  const gy = ((1 - Math.log(Math.tan(latR) + 1 / Math.cos(latR)) / Math.PI) / 2) * n;
  const x = Math.floor(gx);
  const y = Math.floor(gy);
  return { x, y, fx: gx - x, fy: gy - y };
}

export function roadTileCovered(lng: number, lat: number, loaded: ReadonlySet<string>): boolean {
  return finestLoadedTile(lng, lat, loaded) != null;
}

function finestLoadedTile(
  lng: number,
  lat: number,
  loaded: ReadonlySet<string>,
): { z: number; x: number; y: number; fx: number; fy: number } | null {
  for (let z = 14; z >= 10; z--) {
    const tile = lngLatToTile(lng, lat, z);
    if (loaded.has(`${z}/${tile.x}/${tile.y}`)) return { z, ...tile };
  }
  return null;
}

/**
 * Weight for horizon (coarser) roads. 0 where a loaded tile covers the point,
 * rising to 1 across the first missing tile. Live roads use `1 - seam` on that
 * outer ring and 0 outside the loaded set. An empty set leaves live roads alone.
 */
export function horizonSeam(lng: number, lat: number, loaded: ReadonlySet<string>): number {
  if (loaded.size === 0) return 0;
  const cover = finestLoadedTile(lng, lat, loaded);
  if (cover) {
    const { z, x, y, fx, fy } = cover;
    const has = (tx: number, ty: number) => loaded.has(`${z}/${tx}/${ty}`);
    let edge = 1;
    if (!has(x + 1, y)) edge = Math.min(edge, 1 - fx);
    if (!has(x - 1, y)) edge = Math.min(edge, fx);
    if (!has(x, y + 1)) edge = Math.min(edge, 1 - fy);
    if (!has(x, y - 1)) edge = Math.min(edge, fy);
    if (edge >= 0.55) return 0;
    return (1 - edge / 0.55) * 0.85;
  }
  for (let z = 14; z >= 10; z--) {
    const tile = lngLatToTile(lng, lat, z);
    const has = (tx: number, ty: number) => loaded.has(`${z}/${tx}/${ty}`);
    let into = 1;
    let neighbor = false;
    if (has(tile.x - 1, tile.y)) { neighbor = true; into = Math.min(into, tile.fx); }
    if (has(tile.x + 1, tile.y)) { neighbor = true; into = Math.min(into, 1 - tile.fx); }
    if (has(tile.x, tile.y - 1)) { neighbor = true; into = Math.min(into, tile.fy); }
    if (has(tile.x, tile.y + 1)) { neighbor = true; into = Math.min(into, 1 - tile.fy); }
    if (neighbor) return Math.max(0.15, Math.min(1, into / 0.55));
  }
  return 1;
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

/** Pale warm white. Kept off the orange used for 230 kV lines. */
const WARM_WHITE: [number, number, number] = [255, 236, 210];

/**
 * Mid zoom stays a step under full so a lamp does not outshine a transmission line.
 * z13 is close to full: the old 0.58 left the city at about three quarters of the
 * earlier glow. Far lamps are dimmed by distance, not removed.
 */
export function midZoomDim(zoom: number): number {
  if (zoom >= 13.2) return 1;
  if (zoom <= 10.5) return 0.34;
  return 0.34 + ((zoom - 10.5) / 2.7) * 0.66;
}

/** Wider pools up close, where a 4 px halo lights only a handful of ground pixels. */
export function lampPoolScale(zoom: number): number {
  if (zoom >= 14.5) return 1.85;
  if (zoom <= 11.5) return 1.2;
  return 1.2 + ((zoom - 11.5) / 3) * 0.65;
}

/**
 * Screen-pixel ceiling for a lamp sprite. City overview stays a pinpoint.
 * A close street may open a small pool. This is what stops a foreground
 * facility light from drawing as a block-sized disc.
 */
export function lampRadiusCap(zoom: number): number {
  if (zoom <= 11) return 4.5;
  // Street zoom packs a lamp every few pixels. A pool that keeps growing
  // there joins into a white band and hides the asphalt. Shrink back to a pinpoint.
  if (zoom >= 14.2) return 4;
  const overview = 4.5 + ((Math.min(zoom, 13.5) - 11) / 4.2) * 6.5;
  if (zoom <= 13.5) return overview;
  const t = (zoom - 13.5) / 0.7;
  return overview + (4 - overview) * t;
}

export function capLampRadius(zoom: number, px: number): number {
  const cap = lampRadiusCap(zoom);
  return px > cap ? cap : px;
}

/**
 * Near the camera the pool is the zoom cap. A few kilometers out it shrinks
 * to a pinpoint. On a pitched view the horizon compresses a whole road into
 * a few pixels, and a full-size sprite there merges into a tan sheet.
 */
export function lampSpriteRadius(zoom: number, meters: number, px: number): number {
  const cap = capLampRadius(zoom, px);
  if (!(meters > 1800)) return cap;
  const t = Math.min(1, (meters - 1800) / 6500);
  const far = Math.min(2.2, cap);
  return cap + (far - cap) * t;
}

/** Tiny warm core plus a wide soft pool. Town light stays below the line color. */
export function styleLamp(
  lng: number,
  lat: number,
  role: LampRole,
  gain: number,
): Pick<NightPoint, 'core' | 'halo' | 'corePx' | 'haloPx'> {
  const jitter = 0.9 + hash01(lng * 8.1, lat * 3.7) * 0.2;
  const roleGain = role === 'residential' ? 0.62 : role === 'downtown' || role === 'industrial' ? 0.9 : 0.75;
  const g = Math.max(0.2, Math.min(1, gain * jitter * roleGain));
  const coreA = Math.round(Math.min(150, 88 * g));
  const haloA = Math.round(Math.min(150, 118 * g));
  const haloPx = (role === 'downtown' || role === 'industrial' ? 14 : role === 'arterial' ? 12 : 10) * jitter;
  return {
    core: [WARM_WHITE[0], WARM_WHITE[1], WARM_WHITE[2], coreA],
    halo: [255, 214, 176, haloA],
    corePx: 0.65,
    haloPx,
  };
}

/** Scale a lamp's alpha. Below a few percent it is dropped by the caller. */
export function fadeLamp(point: NightPoint, opacity: number): NightPoint {
  const o = Math.max(0, Math.min(1, opacity));
  return {
    ...point,
    core: [point.core[0], point.core[1], point.core[2], Math.round(point.core[3] * o)],
    halo: [point.halo[0], point.halo[1], point.halo[2], Math.round(point.halo[3] * o)],
  };
}

export function roadLights(
  cls: string,
  coords: [number, number][],
  zoom: number,
  _lat: number,
  radiance: (lng: number, lat: number) => number = () => 0.5,
  bounds?: LineBounds,
  field?: LampField,
): NightPoint[] {
  const kind = roadKind(cls);
  if (!kind) return [];
  const style = ROADS[kind];
  if (zoom < style.minZoom) return [];
  const spacing = style.meters * lodScale(zoom);
  const out: NightPoint[] = [];
  for (const [lng, lat] of pointsAlongLine(coords, spacing, bounds)) {
    const dist = field ? groundMeters(field.lng, field.lat, lng, lat) : 0;
    if (field && dist >= field.outerM) continue;
    const lod = field ? distanceLod(dist, field.nearM, field.outerM) : 1;
    const unit = radiance(lng, lat);
    if (!keepLamp(lng, lat, unit, zoom, style.priority)) continue;
    const look = styleLamp(lng, lat, style.role, lampGain(unit, zoom));
    look.haloPx = lampSpriteRadius(zoom, dist, look.haloPx * lampPoolScale(zoom));
    const farDim = lod > 1.05 ? 1 / lod : 1;
    const opacity = (field ? distanceOpacity(dist, field.fullM, field.outerM) : 1) * midZoomDim(zoom) * farDim;
    if (opacity < 0.02) continue;
    out.push(fadeLamp({
      lng,
      lat,
      ...look,
      priority: style.priority,
      minZoom: style.minZoom,
    }, opacity));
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
  const look = styleLamp(lng, lat, role, gain);
  look.haloPx = capLampRadius(zoom, look.haloPx * lampPoolScale(zoom));
  return fadeLamp({
    lng,
    lat,
    ...look,
    priority,
    minZoom,
  }, midZoomDim(zoom));
}

/** Keep the highest-priority lights when a tile is full. */
/** Hard ceiling for one frame. Far lamps are thinned before the nearest ones are dropped. */
export const LAMP_HARD_CAP = 120_000;
/** Largest lamp count in one deck.gl layer. Two sprites each, kept under a 16-bit element budget. */
export const LAMP_CHUNK_MAX = 8_000;

/**
 * How many lamps one layer may carry. `maxElements` is the device's
 * MAX_ELEMENTS_VERTICES; a low WebGL limit forces smaller chunks.
 */
export function lampChunkSize(maxElements: number | null | undefined): number {
  const limit = maxElements && maxElements > 0 ? maxElements : 65_535;
  return Math.max(512, Math.min(LAMP_CHUNK_MAX, Math.floor(limit / 8)));
}

/** Split seated sprites, which are stored in halo/core pairs, into layer-sized chunks. */
export function chunkPairs<T>(rows: T[], pairsPerChunk: number): T[][] {
  const size = Math.max(1, pairsPerChunk) * 2;
  const out: T[][] = [];
  for (let i = 0; i < rows.length; i += size) out.push(rows.slice(i, i + size));
  return out;
}

/**
 * Premultiply for additive ONE/ONE blending. Interleaved MapLibre framebuffers
 * on ANGLE/D3D11 composite premultiplied color; src-alpha into that buffer drops the light.
 */
export function premultiplyLamp(color: [number, number, number, number]): [number, number, number, number] {
  const a = Math.max(0, Math.min(255, color[3])) / 255;
  return [
    Math.round(color[0] * a),
    Math.round(color[1] * a),
    Math.round(color[2] * a),
    Math.round(Math.max(0, Math.min(255, color[3]))),
  ];
}

/**
 * A terrain query that returns 0 is the "no DEM yet" fallback, which plants a lamp
 * at sea level. Under a real depth buffer that lamp is hidden. Use the drawn
 * elevation at the camera instead.
 */
export function usableGround(sampled: number | null, centerDrawn: number | null): number | null {
  if (sampled == null || !Number.isFinite(sampled)) return centerDrawn;
  if (Math.abs(sampled) < 1 && centerDrawn != null && centerDrawn > 30) return centerDrawn;
  return sampled;
}

/**
 * Keep about 120k lamps. The nearest stay dense; the rest of the field is
 * strided so the horizon thins instead of ending in a disk.
 */
export function limitLamps(points: NightPoint[], origin: { lng: number; lat: number }, cap = LAMP_HARD_CAP): NightPoint[] {
  if (points.length <= cap) return points;
  const scored = points.map((point) => ({
    point,
    dist: groundMeters(origin.lng, origin.lat, point.lng, point.lat),
  }));
  scored.sort((a, b) => a.dist - b.dist || a.point.priority - b.point.priority);
  const nearCount = Math.min(scored.length, Math.floor(cap * 0.82));
  const near = scored.slice(0, nearCount).map((row) => row.point);
  const far = scored.slice(nearCount);
  const budget = cap - near.length;
  if (budget <= 0 || !far.length) return near.slice(0, cap);
  const step = Math.max(1, Math.ceil(far.length / budget));
  const picked: NightPoint[] = [];
  for (let i = 0; i < far.length && picked.length < budget; i += step) picked.push(far[i].point);
  return near.concat(picked);
}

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
