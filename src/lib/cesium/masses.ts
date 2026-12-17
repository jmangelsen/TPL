/**
 * Building masses for the whole view. Far footprints get dimmer. They are
 * not dropped, and they are not limited to a disk around downtown.
 */

import type { LngLat } from '../grid3d/geo';
import { haversineM } from '../grid3d/geo';

export type MassBucket = 0 | 1 | 2 | 3;

/** 0 is the block around the camera. 3 is the far neighborhood. None are culled. */
export function massBucket(distM: number): MassBucket {
  if (distM < 1600) return 0;
  if (distM < 4500) return 1;
  if (distM < 10000) return 2;
  return 3;
}

/** Alpha for a footprint. The floor stays visible so a distant block does not vanish. */
export function buildingFade(distM: number): number {
  return [1, 0.84, 0.66, 0.46][massBucket(distM)];
}

export function ringCentroid(ring: LngLat[]): LngLat {
  let lng = 0;
  let lat = 0;
  const n = Math.max(1, ring.length);
  for (const [x, y] of ring) {
    lng += x;
    lat += y;
  }
  return [lng / n, lat / n];
}

export function footprintDistance(ring: LngLat[], lng: number, lat: number): number {
  const mid = ringCentroid(ring);
  return haversineM([lng, lat], mid);
}

function cross(ax: number, ay: number, bx: number, by: number, cx: number, cy: number): number {
  return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
}

function pointInTri(
  px: number, py: number,
  ax: number, ay: number,
  bx: number, by: number,
  cx: number, cy: number,
): boolean {
  const c1 = cross(ax, ay, bx, by, px, py);
  const c2 = cross(bx, by, cx, cy, px, py);
  const c3 = cross(cx, cy, ax, ay, px, py);
  const neg = c1 < 0 || c2 < 0 || c3 < 0;
  const pos = c1 > 0 || c2 > 0 || c3 > 0;
  return !(neg && pos);
}

/** Ear clip. Falls back to a fan if the ring is too messy to clip. */
export function triangulateRing(xs: number[], ys: number[]): number[] {
  const n = xs.length;
  if (n < 3) return [];
  if (n === 3) return [0, 1, 2];
  let area = 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    area += xs[i] * ys[j] - xs[j] * ys[i];
  }
  const ccw = area >= 0;
  const idx = Array.from({ length: n }, (_, i) => i);
  const out: number[] = [];
  let guard = n * n;
  while (idx.length > 3 && guard-- > 0) {
    let clipped = false;
    for (let i = 0; i < idx.length; i++) {
      const ia = idx[(i + idx.length - 1) % idx.length];
      const ib = idx[i];
      const ic = idx[(i + 1) % idx.length];
      const turn = cross(xs[ia], ys[ia], xs[ib], ys[ib], xs[ic], ys[ic]);
      if (ccw ? turn <= 1e-12 : turn >= -1e-12) continue;
      let inside = false;
      for (const p of idx) {
        if (p === ia || p === ib || p === ic) continue;
        if (pointInTri(xs[p], ys[p], xs[ia], ys[ia], xs[ib], ys[ib], xs[ic], ys[ic])) {
          inside = true;
          break;
        }
      }
      if (inside) continue;
      out.push(ia, ib, ic);
      idx.splice(i, 1);
      clipped = true;
      break;
    }
    if (!clipped) break;
  }
  if (idx.length === 3) out.push(idx[0], idx[1], idx[2]);
  else if (out.length === 0) {
    for (let i = 1; i < n - 1; i++) out.push(0, i, i + 1);
  }
  return out;
}

export type MeshDraft = { positions: number[]; indices: number[] };

export function emptyMesh(): MeshDraft {
  return { positions: [], indices: [] };
}

function ringAreaM2(flat: number[]): number {
  const n = flat.length / 2;
  const lat0 = (flat[1] * Math.PI) / 180;
  const cos = Math.max(0.2, Math.cos(lat0));
  let area = 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const ax = flat[i * 2] * 111320 * cos;
    const ay = flat[i * 2 + 1] * 110540;
    const bx = flat[j * 2] * 111320 * cos;
    const by = flat[j * 2 + 1] * 110540;
    area += ax * by - bx * ay;
  }
  return Math.abs(area) * 0.5;
}

/**
 * A ring Cesium can extrude. Consecutive duplicates and a repeated closing
 * point are removed. Collinear, empty, and sub-meter slivers are rejected
 * so they never become a geometry with a missing attribute.
 */
export function usableRing(flat: number[]): number[] | null {
  if (flat.length < 6 || flat.length % 2 !== 0) return null;
  const cleaned: number[] = [];
  const n = flat.length / 2;
  for (let i = 0; i < n; i++) {
    const x = flat[i * 2];
    const y = flat[i * 2 + 1];
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    if (cleaned.length >= 2) {
      const px = cleaned[cleaned.length - 2];
      const py = cleaned[cleaned.length - 1];
      if (Math.abs(px - x) < 1e-7 && Math.abs(py - y) < 1e-7) continue;
    }
    cleaned.push(x, y);
  }
  if (cleaned.length >= 6) {
    const dx = Math.abs(cleaned[0] - cleaned[cleaned.length - 2]);
    const dy = Math.abs(cleaned[1] - cleaned[cleaned.length - 1]);
    if (dx < 1e-7 && dy < 1e-7) cleaned.splice(cleaned.length - 2, 2);
  }
  if (cleaned.length < 6) return null;
  if (ringAreaM2(cleaned) < 0.5) return null;
  return cleaned;
}

/**
 * Walls and a roof in ECEF, appended to the drafts for this distance bucket.
 * `project` returns x,y,z. The ring is lng/lat pairs, already counter-clockwise.
 */
export function appendFootprint(
  walls: MeshDraft,
  roof: MeshDraft,
  flat: number[],
  ground: number,
  top: number,
  project: (lng: number, lat: number, height: number) => [number, number, number],
): void {
  const ring = usableRing(flat);
  if (!ring || !(top > ground)) return;
  const n = ring.length / 2;
  const xs: number[] = [];
  const ys: number[] = [];
  const bottom: [number, number, number][] = [];
  const upper: [number, number, number][] = [];
  for (let i = 0; i < n; i++) {
    const lng = ring[i * 2];
    const lat = ring[i * 2 + 1];
    const b = project(lng, lat, ground);
    const u = project(lng, lat, top);
    if (!b.every(Number.isFinite) || !u.every(Number.isFinite)) return;
    xs.push(lng);
    ys.push(lat);
    bottom.push(b);
    upper.push(u);
  }
  const wallBase = walls.positions.length / 3;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const a = bottom[i];
    const b = bottom[j];
    const c = upper[j];
    const d = upper[i];
    walls.positions.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2], d[0], d[1], d[2]);
    const v = wallBase + i * 4;
    walls.indices.push(v, v + 1, v + 2, v, v + 2, v + 3);
  }
  const tris = triangulateRing(xs, ys);
  if (tris.length < 3 || tris.length % 3 !== 0) return;
  for (const index of tris) {
    if (index < 0 || index >= n) return;
  }
  const roofBase = roof.positions.length / 3;
  for (const p of upper) roof.positions.push(p[0], p[1], p[2]);
  for (const index of tris) roof.indices.push(roofBase + index);
}
