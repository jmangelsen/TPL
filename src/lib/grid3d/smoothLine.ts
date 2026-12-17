/**
 * Transmission geometry seated on the terrain mesh.
 * A corridor is simplified in plan so a kink in the source line does not
 * zigzag, then elevation is sampled along that segment, multiplied by the
 * same exaggeration as the terrain, and lifted a few meters. The line follows
 * the slope instead of cutting a chord through it.
 */

import { haversineM, type LngLat } from './geo';
import { uncoveredLines } from './lineMask';
import { terrainRevision } from '../terrain/drawnElevation';
import { cleanLineElevations } from '../terrain/surfaceHeights';

/** Drop HIFLD kinks smaller than this. Real bends stay. */
export const HIFLD_SIMPLIFY_M = 40;
/** Meters above the terrain, in the same units as the exaggerated elevation. */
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

const drapeCache = new Map<string, [number, number, number][][]>();
const DRAPE_CACHE_MAX = 2500;

export function clearDrapeCache(): void {
  drapeCache.clear();
}

/** True meters MapLibre can drape. A nodata hole is not a riverbed. */
function usableGround(meters: number | null): number | null {
  if (meters == null || !Number.isFinite(meters) || meters < -80 || meters > 7000) return null;
  return meters;
}

/**
 * Contiguous runs whose samples came back loaded. A hole is a break, not a
 * bridge: bridging an unloaded tile is the triangular spike.
 * `terrain` returns true meters. The result z is `meters * exaggeration + lift`.
 */
export function drapeLoadedRuns(
  coords: LngLat[],
  terrain: TerrainMeters,
  exaggeration: number,
  liftM = HIFLD_LIFT_M,
): [number, number, number][][] {
  const simple = simplifyLine(coords);
  if (simple.length < 2) return [];
  const scale = Number.isFinite(exaggeration) && exaggeration > 0 ? exaggeration : 1;
  const lift = Number.isFinite(liftM) ? liftM : 0;
  const cacheKey = `${terrainRevision()}|${scale.toFixed(2)}|${lift}|${simple.map((point) => `${point[0].toFixed(4)},${point[1].toFixed(4)}`).join(';')}`;
  const cached = drapeCache.get(cacheKey);
  if (cached) return cached;
  const sampledCoords: [number, number][] = [];
  const meters: (number | null)[] = [];
  let missed = false;
  for (let i = 1; i < simple.length; i++) {
    const a = simple[i - 1];
    const b = simple[i];
    const steps = Math.max(1, Math.min(48, Math.round(haversineM(a, b) / 60)));
    const from = sampledCoords.length ? 1 : 0;
    for (let step = from; step <= steps; step++) {
      const t = step / steps;
      const lng = a[0] + (b[0] - a[0]) * t;
      const lat = a[1] + (b[1] - a[1]) * t;
      const sampled = usableGround(terrain(lng, lat));
      if (sampled == null) missed = true;
      sampledCoords.push([lng, lat]);
      meters.push(sampled);
    }
  }
  const runs: [number, number, number][][] = [];
  let start = 0;
  const flush = (end: number) => {
    if (end - start < 2) return;
    const sliceCoords = sampledCoords.slice(start, end);
    const cleaned = cleanLineElevations(meters.slice(start, end), 160, sliceCoords.map(([lng, lat]) => ({ lng, lat })));
    const path: [number, number, number][] = [];
    for (let i = 0; i < sliceCoords.length; i++) {
      const z = cleaned[i];
      if (z == null) continue;
      path.push([sliceCoords[i][0], sliceCoords[i][1], z * scale + lift]);
    }
    if (path.length >= 2) runs.push(path);
  };
  for (let i = 0; i <= meters.length; i++) {
    if (i === meters.length || meters[i] == null) {
      flush(i);
      start = i + 1;
    }
  }
  if (!missed && runs.length) {
    if (drapeCache.size > DRAPE_CACHE_MAX) drapeCache.clear();
    drapeCache.set(cacheKey, runs);
  }
  return runs;
}

/**
 * Terrain-following path for one HIFLD part.
 * Plan stays on the simplified segment. Height is sampled along it so a slope
 * is followed instead of cut. An unloaded stretch is left out rather than joined.
 */
export function smoothTransmissionLine(
  coords: LngLat[],
  terrain: TerrainMeters,
  exaggeration: number,
  liftM = HIFLD_LIFT_M,
): [number, number, number][] | null {
  const runs = drapeLoadedRuns(coords, terrain, exaggeration, liftM);
  if (!runs.length) return null;
  return runs.reduce((best, run) => (run.length > best.length ? run : best));
}

export type HifldPart = { coords: LngLat[]; voltageKv: number | null };

/** Ends closer than this are one snapped hub, not separate towers. */
export const SHARED_END_M = 40;
/** Pull a shared hub back to the edge of a substation yard. */
export const YARD_PULLBACK_M = 110;
/** Leftover pieces shorter than this are the floating dashes, not a circuit. */
export const STUB_M = 90;

function lineLengthM(coords: LngLat[]): number {
  let length = 0;
  for (let i = 1; i < coords.length; i++) length += haversineM(coords[i - 1], coords[i]);
  return length;
}

/**
 * Several circuits that share one HIFLD vertex draw as a fan into a white dot.
 * Each long approach stops a yard-width short of that hub, along its own heading.
 * A normal two-line junction is left alone.
 */
export function spreadSharedEnds(lines: LngLat[][], yardM = YARD_PULLBACK_M): LngLat[][] {
  const cell = SHARED_END_M / 111320;
  const hubs = new Map<string, { at: LngLat; n: number }>();
  const touch = (point: LngLat) => {
    const key = `${Math.round(point[0] / cell)}:${Math.round(point[1] / cell)}`;
    const row = hubs.get(key);
    if (row) row.n += 1;
    else hubs.set(key, { at: [point[0], point[1]], n: 1 });
  };
  for (const line of lines) {
    if (line.length < 2) continue;
    touch(line[0]);
    touch(line[line.length - 1]);
  }
  const shared = [...hubs.values()].filter((hub) => hub.n >= 3);
  if (!shared.length) return lines;
  return lines.map((line) => {
    const next = line.map((point) => [point[0], point[1]] as LngLat);
    retreat(next, 0, shared, yardM);
    retreat(next, next.length - 1, shared, yardM);
    return next;
  });
}

function retreat(line: LngLat[], index: number, hubs: { at: LngLat; n: number }[], yardM: number): void {
  const point = line[index];
  const hub = hubs.find((row) => haversineM(row.at, point) <= SHARED_END_M);
  if (!hub || line.length < 2 || lineLengthM(line) < yardM + 20) return;
  const towardEnd = index !== 0;
  let left = yardM;
  let i = towardEnd ? line.length - 1 : 0;
  const stepDir = towardEnd ? -1 : 1;
  while (i + stepDir >= 0 && i + stepDir < line.length) {
    const next = i + stepDir;
    const step = haversineM(line[i], line[next]);
    if (step >= left) {
      const t = step < 1e-6 ? 1 : left / step;
      const a = line[i];
      const b = line[next];
      const moved: LngLat = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      if (towardEnd) line.splice(i, line.length - i, moved);
      else line.splice(0, i + 1, moved);
      return;
    }
    left -= step;
    i = next;
  }
}

/** A same-voltage end that stops just short of the next circuit is one line with a gap. */
export function joinDetachedEnds(lines: HifldPart[], gapM = 120): HifldPart[] {
  const copy = lines.map((line) => ({
    voltageKv: line.voltageKv,
    coords: line.coords.map((point) => [point[0], point[1]] as LngLat),
  }));
  for (let i = 0; i < copy.length; i++) {
    for (const end of [0, 1]) {
      const index = end === 0 ? 0 : copy[i].coords.length - 1;
      const point = copy[i].coords[index];
      const hits: LngLat[] = [];
      let joined = false;
      for (let j = 0; j < copy.length; j++) {
        if (j === i || copy[j].voltageKv !== copy[i].voltageKv) continue;
        for (const other of [0, copy[j].coords.length - 1]) {
          const q = copy[j].coords[other];
          const distance = haversineM(point, q);
          if (distance < 25) joined = true;
          else if (distance <= gapM) hits.push(q);
        }
      }
      if (!joined && hits.length === 1) copy[i].coords[index] = [hits[0][0], hits[0][1]];
    }
  }
  return copy;
}

function dedupeLines(lines: HifldPart[]): HifldPart[] {
  const seen = new Set<string>();
  const out: HifldPart[] = [];
  for (const line of lines) {
    if (line.coords.length < 2) continue;
    const key = `${line.voltageKv ?? ''}:${line.coords.map((point) => `${point[0].toFixed(3)},${point[1].toFixed(3)}`).join(';')}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(line);
  }
  return out;
}

/** Drop duplicate chords, close a one-circuit gap, and stop a shared hub at the yard. */
export function prepareLineEnds(lines: HifldPart[]): HifldPart[] {
  const joined = joinDetachedEnds(dedupeLines(lines));
  const spread = spreadSharedEnds(joined.map((line) => line.coords));
  const out: HifldPart[] = [];
  for (let i = 0; i < joined.length; i++) {
    if (lineLengthM(spread[i]) < STUB_M) continue;
    out.push({ coords: spread[i], voltageKv: joined[i].voltageKv });
  }
  return out;
}

/** HIFLD pieces with no tower span, each drawn seated on the terrain. */
export function smoothedFallback(
  lines: HifldPart[],
  covered: LngLat[][],
  terrain: TerrainMeters,
  exaggeration: number,
): { path: [number, number, number][]; voltageKv: number | null }[] {
  const out: { path: [number, number, number][]; voltageKv: number | null }[] = [];
  for (const line of prepareLineEnds(lines)) {
    if (line.coords.length < 2) continue;
    const pieces = covered.length ? uncoveredLines([line.coords], covered) : [line.coords];
    for (const piece of pieces) {
      for (const path of drapeLoadedRuns(piece, terrain, exaggeration)) {
        out.push({ path, voltageKv: line.voltageKv });
      }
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
