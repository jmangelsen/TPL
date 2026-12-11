/**
 * Transmission geometry that does not follow the terrain mesh.
 * A corridor is simplified, then each remaining segment is a straight chord:
 * elevation is sampled only at the segment ends, multiplied by the same
 * exaggeration as the terrain, and lifted a few meters so it clears the
 * surface at those ends. Intermediate DEM bumps are not sampled.
 */

import { haversineM, type LngLat } from './geo';
import { uncoveredLines } from './lineMask';

/** Drop HIFLD kinks smaller than this. Real bends stay. */
export const HIFLD_SIMPLIFY_M = 40;
/** Meters above the endpoint chord, in the same units as the exaggerated elevation. */
export const HIFLD_LIFT_M = 8;

export type TerrainMeters = (lng: number, lat: number) => number | null;

export function simplifyLine(coords: LngLat[], toleranceM = HIFLD_SIMPLIFY_M): LngLat[] {
  if (coords.length <= 2) return coords.map((coord) => [coord[0], coord[1]]);
  const keep = new Array<boolean>(coords.length).fill(false);
  keep[0] = true;
  keep[coords.length - 1] = true;
  const stack: [number, number][] = [[0, coords.length - 1]];
  while (stack.length) {
    const [start, end] = stack.pop() as [number, number];
    let max = 0;
    let at = -1;
    for (let i = start + 1; i < end; i++) {
      const distance = crossTrackM(coords[i], coords[start], coords[end]);
      if (distance > max) {
        max = distance;
        at = i;
      }
    }
    if (at >= 0 && max > toleranceM) {
      keep[at] = true;
      stack.push([start, at], [at, end]);
    }
  }
  return coords.filter((_, index) => keep[index]).map((coord) => [coord[0], coord[1]]);
}

/**
 * Straight exaggerated chord for one HIFLD part.
 * `terrain` returns true meters. The result z is `meters * exaggeration + lift`.
 * Points stay on the simplified segment, so a rough 5× mesh cannot zig-zag them.
 */
export function smoothTransmissionLine(
  coords: LngLat[],
  terrain: TerrainMeters,
  exaggeration: number,
  liftM = HIFLD_LIFT_M,
): [number, number, number][] | null {
  const simple = simplifyLine(coords);
  if (simple.length < 2) return null;
  const scale = Number.isFinite(exaggeration) && exaggeration > 0 ? exaggeration : 1;
  const lift = Number.isFinite(liftM) ? liftM : 0;
  const path: [number, number, number][] = [];
  for (let i = 1; i < simple.length; i++) {
    const a = simple[i - 1];
    const b = simple[i];
    const za = terrain(a[0], a[1]);
    const zb = terrain(b[0], b[1]);
    if (za == null || zb == null) continue;
    const z0 = za * scale + lift;
    const z1 = zb * scale + lift;
    const steps = Math.max(1, Math.min(32, Math.round(haversineM(a, b) / 80)));
    const from = path.length ? 1 : 0;
    for (let step = from; step <= steps; step++) {
      const t = step / steps;
      path.push([
        a[0] + (b[0] - a[0]) * t,
        a[1] + (b[1] - a[1]) * t,
        z0 + (z1 - z0) * t,
      ]);
    }
  }
  return path.length >= 2 ? path : null;
}

export type HifldPart = { coords: LngLat[]; voltageKv: number | null };

/** HIFLD pieces with no tower span, each drawn as an exaggerated endpoint chord. */
export function smoothedFallback(
  lines: HifldPart[],
  covered: LngLat[][],
  terrain: TerrainMeters,
  exaggeration: number,
): { path: [number, number, number][]; voltageKv: number | null }[] {
  const out: { path: [number, number, number][]; voltageKv: number | null }[] = [];
  for (const line of lines) {
    if (line.coords.length < 2) continue;
    const pieces = covered.length ? uncoveredLines([line.coords], covered) : [line.coords];
    for (const piece of pieces) {
      const path = smoothTransmissionLine(piece, terrain, exaggeration);
      if (path) out.push({ path, voltageKv: line.voltageKv });
    }
  }
  return out;
}

/** Meters from point to the infinite segment, clamped to the segment. */
export function crossTrackM(point: LngLat, a: LngLat, b: LngLat): number {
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

/** 0 at `a`, 1 at `b`, measured along the segment in meters. */
export function segmentT(point: LngLat, a: LngLat, b: LngLat): number {
  const lat = ((a[1] + b[1]) / 2) * Math.PI / 180;
  const kx = 111320 * Math.cos(lat);
  const ky = 110540;
  const dx = (b[0] - a[0]) * kx;
  const dy = (b[1] - a[1]) * ky;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return 0;
  const px = (point[0] - a[0]) * kx;
  const py = (point[1] - a[1]) * ky;
  return Math.max(0, Math.min(1, (px * dx + py * dy) / len2));
}
