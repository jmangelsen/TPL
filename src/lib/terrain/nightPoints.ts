/**
 * Procedural night lights. Pure geometry: the map layer seats them on terrain
 * and draws them as small additive points. Spacing is deterministic, so a road
 * does not reshuffle when the camera moves.
 */

export const LIGHTS_PER_TILE = 240;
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

export function pointLightsOn(zoom: number, night: number, on: boolean): boolean {
  return on && night > 0.35 && zoom >= POINT_LIGHT_MIN_ZOOM;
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

/** Points along a polyline. The phase comes from the first coordinate. */
export function pointsAlongLine(coords: [number, number][], spacingM: number): [number, number][] {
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
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      walked += spacingM;
      if (out.length >= 80) return out;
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
  if (cls === 'residential' || cls === 'living_street') return 'residential';
  if (cls === 'service') return 'service';
  return null;
}

const ROADS: Record<RoadKind, {
  minZoom: number;
  /** Gap between lamps, in screen pixels, so a highway stays a string of points at every zoom. */
  spacingPx: number;
  core: NightPoint['core'];
  halo: NightPoint['halo'];
  corePx: number;
  haloPx: number;
  priority: number;
}> = {
  motorway: { minZoom: 10, spacingPx: 16, core: [255, 226, 186, 210], halo: [255, 160, 60, 36], corePx: 1.6, haloPx: 3.8, priority: 0 },
  primary: { minZoom: 10, spacingPx: 20, core: [255, 186, 96, 190], halo: [240, 120, 36, 28], corePx: 1.45, haloPx: 3.3, priority: 1 },
  secondary: { minZoom: 11, spacingPx: 26, core: [250, 168, 76, 160], halo: [200, 96, 28, 22], corePx: 1.3, haloPx: 2.8, priority: 5 },
  tertiary: { minZoom: 12, spacingPx: 34, core: [236, 150, 64, 130], halo: [170, 78, 22, 16], corePx: 1.15, haloPx: 2.4, priority: 7 },
  residential: { minZoom: 13.5, spacingPx: 44, core: [245, 170, 100, 110], halo: [150, 64, 18, 12], corePx: 1.05, haloPx: 2.1, priority: 9 },
  service: { minZoom: 14.5, spacingPx: 54, core: [190, 140, 84, 70], halo: [120, 54, 16, 10], corePx: 1, haloPx: 1.8, priority: 10 },
};

export function metersPerPixel(zoom: number, lat: number): number {
  return (156543.03392 * Math.cos((lat * Math.PI) / 180)) / 2 ** zoom;
}

export function roadLights(cls: string, coords: [number, number][], zoom: number, lat: number): NightPoint[] {
  const kind = roadKind(cls);
  if (!kind) return [];
  const style = ROADS[kind];
  if (zoom < style.minZoom) return [];
  const spacing = Math.max(18, style.spacingPx * metersPerPixel(zoom, lat));
  return pointsAlongLine(coords, spacing).map(([lng, lat]) => ({
    lng,
    lat,
    core: style.core,
    halo: style.halo,
    corePx: style.corePx,
    haloPx: style.haloPx,
    priority: style.priority,
    minZoom: style.minZoom,
  }));
}

function hash01(lng: number, lat: number): number {
  const h = Math.abs(Math.sin(lng * 12.9898 + lat * 78.233) * 43758.5453);
  return h - Math.floor(h);
}

/** One cluster on a footprint. Ordinary buildings are thinned; industrial sites stay. */
export function buildingLight(lng: number, lat: number, industrial: boolean): NightPoint | null {
  if (industrial) {
    return {
      lng,
      lat,
      core: [245, 242, 224, 230],
      halo: [255, 214, 150, 72],
      corePx: 2.5,
      haloPx: 9,
      priority: 4,
      minZoom: 10,
    };
  }
  if (hash01(lng, lat) > 0.18) return null;
  return {
    lng,
    lat,
    core: [255, 204, 140, 150],
    halo: [230, 130, 50, 32],
    corePx: 1.5,
    haloPx: 4.5,
    priority: 8,
    minZoom: 12,
  };
}

export function siteLight(kind: 'plant' | 'substation' | 'campus', lng: number, lat: number): NightPoint {
  if (kind === 'plant') {
    return { lng, lat, core: [255, 244, 220, 240], halo: [255, 170, 70, 88], corePx: 2.8, haloPx: 11, priority: 2, minZoom: 10 };
  }
  if (kind === 'substation') {
    return { lng, lat, core: [255, 228, 170, 230], halo: [255, 190, 90, 76], corePx: 2.3, haloPx: 8.5, priority: 3, minZoom: 10 };
  }
  return { lng, lat, core: [226, 236, 255, 235], halo: [170, 200, 255, 64], corePx: 2.4, haloPx: 9, priority: 3, minZoom: 10 };
}

/** Keep the highest-priority lights when a tile is full. */
export function capByTile(points: NightPoint[], cap = LIGHTS_PER_TILE): NightPoint[] {
  const sorted = points.slice().sort((a, b) => a.priority - b.priority || a.lng - b.lng);
  const counts = new Map<string, number>();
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
