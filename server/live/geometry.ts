import type { GeoGeometry } from "./cache.ts";

type Pt = [number, number];

const WEB_MERCATOR_LIMIT = 20037508.342789244;

function looksProjected(x: number, y: number): boolean {
  return Math.abs(x) > 180 || Math.abs(y) > 90;
}

export function webMercatorToLonLat(x: number, y: number): Pt {
  const lon = (x / WEB_MERCATOR_LIMIT) * 180;
  const latRad = Math.atan(Math.sinh((y / WEB_MERCATOR_LIMIT) * Math.PI));
  return [round4(lon), round4((latRad * 180) / Math.PI)];
}

function round4(n: number): number {
  return Math.round(n * 1e4) / 1e4;
}

function convertPair(pair: number[]): Pt {
  const x = Number(pair[0]);
  const y = Number(pair[1]);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return [0, 0];
  if (looksProjected(x, y)) return webMercatorToLonLat(x, y);
  return [round4(x), round4(y)];
}

function walkCoords(coords: unknown): unknown {
  if (!Array.isArray(coords)) return coords;
  if (coords.length >= 2 && typeof coords[0] === "number" && typeof coords[1] === "number") {
    return convertPair(coords as number[]);
  }
  return coords.map(walkCoords);
}

/** Reproject web-mercator pairs and round. Returns null for empty or unknown geometry. */
export function normalizeGeometry(input: unknown): GeoGeometry | null {
  if (!input || typeof input !== "object") return null;
  const geom = input as { type?: string; coordinates?: unknown };
  if (!geom.type || geom.coordinates == null) return null;
  const coordinates = walkCoords(geom.coordinates);
  if (geom.type === "Point" || geom.type === "Polygon" || geom.type === "MultiPolygon") {
    return { type: geom.type, coordinates } as GeoGeometry;
  }
  return null;
}

function segDist2(p: Pt, a: Pt, b: Pt): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) {
    const ex = p[0] - a[0];
    const ey = p[1] - a[1];
    return ex * ex + ey * ey;
  }
  let t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  const x = a[0] + t * dx - p[0];
  const y = a[1] + t * dy - p[1];
  return x * x + y * y;
}

function radialThin(ring: Pt[], minDeg: number): Pt[] {
  if (ring.length <= 8) return ring.slice();
  const min2 = minDeg * minDeg;
  const out: Pt[] = [ring[0]];
  for (let i = 1; i < ring.length - 1; i++) {
    const q = out[out.length - 1];
    const dx = ring[i][0] - q[0];
    const dy = ring[i][1] - q[1];
    if (dx * dx + dy * dy >= min2) out.push(ring[i]);
  }
  out.push(ring[ring.length - 1]);
  return out;
}

function douglasPeucker(points: Pt[], tolerance: number): Pt[] {
  if (points.length <= 4) return points.slice();
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack: Array<[number, number]> = [[0, points.length - 1]];
  const tol2 = tolerance * tolerance;
  while (stack.length) {
    const [start, end] = stack.pop() as [number, number];
    let maxD = 0;
    let idx = -1;
    for (let i = start + 1; i < end; i++) {
      const d = segDist2(points[i], points[start], points[end]);
      if (d > maxD) {
        maxD = d;
        idx = i;
      }
    }
    if (idx !== -1 && maxD > tol2) {
      keep[idx] = 1;
      stack.push([start, idx], [idx, end]);
    }
  }
  const out: Pt[] = [];
  for (let i = 0; i < points.length; i++) if (keep[i]) out.push(points[i]);
  return out;
}

function simplifyRing(ring: unknown, tolerance: number): Pt[] {
  if (!Array.isArray(ring) || ring.length < 4) return [];
  const pts = (ring as Pt[]).filter((p) => Array.isArray(p) && p.length >= 2);
  const thinned = radialThin(pts, tolerance * 0.35);
  const simplified = douglasPeucker(thinned, tolerance);
  if (simplified.length < 4) return [];
  const first = simplified[0];
  const last = simplified[simplified.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) simplified.push([first[0], first[1]]);
  return simplified.length >= 4 ? simplified : [];
}

/** Simplify polygon rings so national layers stay small enough to serve. */
export function simplifyGeometry(geometry: GeoGeometry | null, tolerance: number): GeoGeometry | null {
  if (!geometry) return null;
  if (geometry.type === "Point") return geometry;
  if (geometry.type === "Polygon") {
    const rings = geometry.coordinates.map((ring) => simplifyRing(ring, tolerance)).filter((ring) => ring.length >= 4);
    return rings.length ? { type: "Polygon", coordinates: rings } : null;
  }
  const polygons = geometry.coordinates
    .map((polygon) => polygon.map((ring) => simplifyRing(ring, tolerance)).filter((ring) => ring.length >= 4))
    .filter((polygon) => polygon.length);
  return polygons.length ? { type: "MultiPolygon", coordinates: polygons } : null;
}

export function bboxOf(geometry: GeoGeometry | null): [number, number, number, number] | null {
  if (!geometry) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const visit = (coords: unknown) => {
    if (!Array.isArray(coords)) return;
    if (typeof coords[0] === "number" && typeof coords[1] === "number") {
      const x = coords[0] as number;
      const y = coords[1] as number;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
      return;
    }
    for (const child of coords) visit(child);
  };
  visit(geometry.coordinates);
  if (!Number.isFinite(minX)) return null;
  return [minX, minY, maxX, maxY];
}

export function bboxesOverlap(a: [number, number, number, number], b: [number, number, number, number]): boolean {
  return a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];
}

export function isoNow(): string {
  return new Date().toISOString();
}

export function parseTime(value: unknown): string | null {
  if (value == null || value === "") return null;
  if (typeof value === "number" && Number.isFinite(value)) {
    const ms = value > 1e12 ? value : value > 1e9 ? value * 1000 : NaN;
    if (!Number.isFinite(ms)) return null;
    const date = new Date(ms);
    return Number.isFinite(date.getTime()) ? date.toISOString() : null;
  }
  const text = String(value).trim();
  if (!text || text === "null") return null;
  const parsed = Date.parse(text);
  if (Number.isFinite(parsed)) return new Date(parsed).toISOString();
  return null;
}

export function numOrNull(value: unknown): number | null {
  if (value == null || value === "") return null;
  const n = typeof value === "number" ? value : Number(String(value).replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
}

/** Customer counts of 0 from these feeds are treated as missing, not a measured zero. */
export function positiveOrNull(value: unknown): number | null {
  const n = numOrNull(value);
  if (n == null || n <= 0) return null;
  return n;
}
