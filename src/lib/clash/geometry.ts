/**
 * Local-meter geometry for clash tests. Rings are [lng, lat], closed or open.
 */

import { haversineM, metersPerDegLng, type LngLat } from '../grid3d/geo';
import { pointInRing } from '../seating';

export type BBox = { west: number; south: number; east: number; north: number };

export function ringBBox(ring: LngLat[]): BBox {
  let west = Infinity;
  let east = -Infinity;
  let south = Infinity;
  let north = -Infinity;
  for (const [lng, lat] of ring) {
    west = Math.min(west, lng);
    east = Math.max(east, lng);
    south = Math.min(south, lat);
    north = Math.max(north, lat);
  }
  return { west, south, east, north };
}

export function boxesOverlap(a: BBox, b: BBox, padDeg = 0): boolean {
  return a.west - padDeg <= b.east && a.east + padDeg >= b.west && a.south - padDeg <= b.north && a.north + padDeg >= b.south;
}

export function pointSegmentM(point: LngLat, a: LngLat, b: LngLat): number {
  const lat = point[1] * Math.PI / 180;
  const kx = 111320 * Math.cos(lat);
  const ky = 110540;
  const ax = (a[0] - point[0]) * kx;
  const ay = (a[1] - point[1]) * ky;
  const bx = (b[0] - point[0]) * kx;
  const by = (b[1] - point[1]) * ky;
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2));
  return Math.hypot(ax + dx * t, ay + dy * t);
}

function orient(a: LngLat, b: LngLat, c: LngLat): number {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

function onSeg(a: LngLat, b: LngLat, c: LngLat): boolean {
  return Math.min(a[0], b[0]) - 1e-12 <= c[0] && c[0] <= Math.max(a[0], b[0]) + 1e-12
    && Math.min(a[1], b[1]) - 1e-12 <= c[1] && c[1] <= Math.max(a[1], b[1]) + 1e-12;
}

export function segmentsCross(a: LngLat, b: LngLat, c: LngLat, d: LngLat): boolean {
  const o1 = orient(a, b, c);
  const o2 = orient(a, b, d);
  const o3 = orient(c, d, a);
  const o4 = orient(c, d, b);
  if ((o1 > 0 && o2 < 0 || o1 < 0 && o2 > 0) && (o3 > 0 && o4 < 0 || o3 < 0 && o4 > 0)) return true;
  if (Math.abs(o1) < 1e-14 && onSeg(a, b, c)) return true;
  if (Math.abs(o2) < 1e-14 && onSeg(a, b, d)) return true;
  if (Math.abs(o3) < 1e-14 && onSeg(c, d, a)) return true;
  if (Math.abs(o4) < 1e-14 && onSeg(c, d, b)) return true;
  return false;
}

export function openRing(ring: LngLat[]): LngLat[] {
  if (ring.length > 1 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1]) {
    return ring.slice(0, -1);
  }
  return ring;
}

/** True when the segment enters the ring, including an endpoint inside. */
export function segmentHitsRing(a: LngLat, b: LngLat, ring: LngLat[]): boolean {
  if (pointInRing(a[0], a[1], ring) || pointInRing(b[0], b[1], ring)) return true;
  const pts = openRing(ring);
  for (let i = 0; i < pts.length; i++) {
    const c = pts[i];
    const d = pts[(i + 1) % pts.length];
    if (segmentsCross(a, b, c, d)) return true;
  }
  return false;
}

export function ringsHit(a: LngLat[], b: LngLat[]): boolean {
  if (!boxesOverlap(ringBBox(a), ringBBox(b))) return false;
  const pa = openRing(a);
  const pb = openRing(b);
  if (pa.some((p) => pointInRing(p[0], p[1], b)) || pb.some((p) => pointInRing(p[0], p[1], a))) return true;
  for (let i = 0; i < pa.length; i++) {
    const a0 = pa[i];
    const a1 = pa[(i + 1) % pa.length];
    for (let j = 0; j < pb.length; j++) {
      if (segmentsCross(a0, a1, pb[j], pb[(j + 1) % pb.length])) return true;
    }
  }
  return false;
}

function toLocal(ring: LngLat[], origin: LngLat): [number, number][] {
  const kx = metersPerDegLng(origin[1]);
  const ky = 110540;
  return openRing(ring).map(([lng, lat]) => [(lng - origin[0]) * kx, (lat - origin[1]) * ky]);
}

function signedArea(poly: [number, number][]): number {
  let sum = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % poly.length];
    sum += p[0] * q[1] - q[0] * p[1];
  }
  return sum / 2;
}

function ensureCcw(poly: [number, number][]): [number, number][] {
  return signedArea(poly) < 0 ? [...poly].reverse() : poly;
}

function clip(subject: [number, number][], edgeA: [number, number], edgeB: [number, number]): [number, number][] {
  if (!subject.length) return [];
  const out: [number, number][] = [];
  const inside = (p: [number, number]) => (edgeB[0] - edgeA[0]) * (p[1] - edgeA[1]) - (edgeB[1] - edgeA[1]) * (p[0] - edgeA[0]) >= -1e-8;
  const meet = (p: [number, number], q: [number, number]): [number, number] => {
    const r: [number, number] = [q[0] - p[0], q[1] - p[1]];
    const s: [number, number] = [edgeB[0] - edgeA[0], edgeB[1] - edgeA[1]];
    const den = r[0] * s[1] - r[1] * s[0];
    if (Math.abs(den) < 1e-12) return q;
    const t = ((edgeA[0] - p[0]) * s[1] - (edgeA[1] - p[1]) * s[0]) / den;
    return [p[0] + t * r[0], p[1] + t * r[1]];
  };
  let prev = subject[subject.length - 1];
  for (const cur of subject) {
    const curIn = inside(cur);
    const prevIn = inside(prev);
    if (curIn) {
      if (!prevIn) out.push(meet(prev, cur));
      out.push(cur);
    } else if (prevIn) out.push(meet(prev, cur));
    prev = cur;
  }
  return out;
}

/**
 * Intersection area in square meters. Zero when the rings only touch or miss.
 * Both rings share one origin. Projecting each from its own first vertex
 * makes any real touch report the subject's whole area.
 */
export function intersectionAreaM2(a: LngLat[], b: LngLat[]): number {
  if (!ringsHit(a, b)) return 0;
  const origin = a[0];
  let poly = ensureCcw(toLocal(a, origin));
  const clipper = ensureCcw(toLocal(b, origin));
  if (poly.length < 3 || clipper.length < 3) return 0;
  for (let i = 0; i < clipper.length; i++) {
    poly = clip(poly, clipper[i], clipper[(i + 1) % clipper.length]);
    if (poly.length < 3) return 0;
  }
  let sum = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % poly.length];
    sum += p[0] * q[1] - q[0] * p[1];
  }
  return Math.abs(sum) / 2;
}

export function lineNearRing(line: LngLat[], ring: LngLat[], withinM: number): { hit: boolean; meters: number; at: LngLat } {
  let best = Infinity;
  let at: LngLat = line[0] || [0, 0];
  const pts = openRing(ring);
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1];
    const b = line[i];
    if (segmentHitsRing(a, b, ring)) return { hit: true, meters: 0, at: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] };
    for (const p of pts) {
      const d = pointSegmentM(p, a, b);
      if (d < best) {
        best = d;
        at = p;
      }
    }
  }
  for (const p of line) {
    if (pointInRing(p[0], p[1], ring)) return { hit: true, meters: 0, at: p };
  }
  return { hit: best <= withinM, meters: best, at };
}

export class CellIndex<T> {
  private cells = new Map<string, T[]>();
  constructor(private sizeDeg: number, private box: (item: T) => BBox) {}

  add(item: T): void {
    const b = this.box(item);
    const x0 = Math.floor(b.west / this.sizeDeg);
    const x1 = Math.floor(b.east / this.sizeDeg);
    const y0 = Math.floor(b.south / this.sizeDeg);
    const y1 = Math.floor(b.north / this.sizeDeg);
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        const key = `${x}:${y}`;
        const list = this.cells.get(key);
        if (list) list.push(item);
        else this.cells.set(key, [item]);
      }
    }
  }

  query(box: BBox): T[] {
    const x0 = Math.floor(box.west / this.sizeDeg);
    const x1 = Math.floor(box.east / this.sizeDeg);
    const y0 = Math.floor(box.south / this.sizeDeg);
    const y1 = Math.floor(box.north / this.sizeDeg);
    const seen = new Set<T>();
    const out: T[] = [];
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        const list = this.cells.get(`${x}:${y}`);
        if (!list) continue;
        for (const item of list) {
          if (seen.has(item)) continue;
          seen.add(item);
          out.push(item);
        }
      }
    }
    return out;
  }
}

export function nearestOnSegment(point: LngLat, a: LngLat, b: LngLat): LngLat {
  const d = haversineM(a, b);
  if (!(d > 0)) return a;
  const lat = point[1] * Math.PI / 180;
  const kx = 111320 * Math.cos(lat);
  const ky = 110540;
  const ax = 0;
  const ay = 0;
  const px = (point[0] - a[0]) * kx;
  const py = (point[1] - a[1]) * ky;
  const bx = (b[0] - a[0]) * kx;
  const by = (b[1] - a[1]) * ky;
  const len2 = bx * bx + by * by;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, (px * bx + py * by) / len2));
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  void ax;
  void ay;
}
