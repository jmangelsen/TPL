/**
 * True-meter road ribbons. Width comes from the street class and does not
 * change with zoom, pitch, or relief. The profile is sampled along the
 * centerline, low-pass filtered, and clamped to a realistic grade. The drawn
 * height is that true elevation times the same exaggeration as the mesh.
 */
import { offsetPolyline } from './cityStyle';
import { drapeElevations } from './surfaceHeights';

export const ROAD_SAMPLE_M = 15;
export const HIGHWAY_MAX_GRADE = 0.07;
export const STREET_MAX_GRADE = 0.12;
/** Flat bed past the asphalt (and sidewalk, when the caller included it). */
export const CORRIDOR_SHOULDER_M = 0.6;
/** Minimum ramp back to the DEM, in true meters. */
export const CORRIDOR_BLEND_M = 6;
/**
 * Longest cut/fill ramp. A taller step spreads across more of this distance so
 * the shoulder stays near the street grade instead of a vertical face. 5× relief
 * then draws that same gentle grade, not a wall.
 */
export const CORRIDOR_BLEND_MAX_M = 180;
/** Sits just above the flattened mesh. */
export const ROAD_LIFT_M = 0.3;
/** Extra true meters above the drawn mesh when the grade line sits under it. */
export const ROAD_CLEAR_M = 0.55;

export function maxGradeForClass(cls: string): number {
  if (cls === 'motorway' || cls === 'trunk' || cls === 'primary') return HIGHWAY_MAX_GRADE;
  return STREET_MAX_GRADE;
}

export function groundMeters(aLng: number, aLat: number, bLng: number, bLat: number): number {
  const lat = ((aLat + bLat) / 2) * Math.PI / 180;
  const dx = (bLng - aLng) * 111320 * Math.cos(lat);
  const dy = (bLat - aLat) * 110540;
  return Math.hypot(dx, dy);
}

export interface ProfileSample {
  lng: number;
  lat: number;
  /** True meters, exaggeration not applied. */
  z: number;
}

export interface EdgeSeat {
  lng: number;
  lat: number;
  /** Drawn road surface: true z × exaggeration + lift. */
  z: number;
  side: 1 | -1;
}

/**
 * Replace a sharp corner with a short curve so a switchback is not one kink.
 * The original vertices stay when the turn is already gentle.
 */
export function filletLine(line: [number, number][], radiusM = 16): [number, number][] {
  if (line.length < 3) return line.map((point) => [point[0], point[1]]);
  const out: [number, number][] = [[line[0][0], line[0][1]]];
  for (let i = 1; i < line.length - 1; i++) {
    const a = line[i - 1];
    const b = line[i];
    const c = line[i + 1];
    const d1 = groundMeters(a[0], a[1], b[0], b[1]);
    const d2 = groundMeters(b[0], b[1], c[0], c[1]);
    const trim = Math.min(radiusM, d1 * 0.45, d2 * 0.45);
    if (trim < 4 || d1 < 0.5 || d2 < 0.5) {
      out.push([b[0], b[1]]);
      continue;
    }
    const p1: [number, number] = [b[0] + (a[0] - b[0]) * (trim / d1), b[1] + (a[1] - b[1]) * (trim / d1)];
    const p2: [number, number] = [b[0] + (c[0] - b[0]) * (trim / d2), b[1] + (c[1] - b[1]) * (trim / d2)];
    out.push(p1);
    for (let step = 1; step <= 3; step++) {
      const t = step / 4;
      const u = 1 - t;
      out.push([
        u * u * p1[0] + 2 * u * t * b[0] + t * t * p2[0],
        u * u * p1[1] + 2 * u * t * b[1] + t * t * p2[1],
      ]);
    }
    out.push(p2);
  }
  const last = line[line.length - 1];
  out.push([last[0], last[1]]);
  return out;
}

/**
 * Pull each end a short distance past the vertex so a tile-clipped way
 * overlaps its neighbor instead of opening a seam. The extra length is
 * along the end tangent, so it does not grow a spike.
 */
export function overlapEnds(line: [number, number][], extraM = 1.6): [number, number][] {
  if (line.length < 2 || extraM <= 0) return line.map((point) => [point[0], point[1]]);
  const out = line.map((point) => [point[0], point[1]] as [number, number]);
  const grow = (from: [number, number], toward: [number, number]): [number, number] => {
    const dist = groundMeters(from[0], from[1], toward[0], toward[1]);
    if (dist < 0.5) return [from[0], from[1]];
    const t = extraM / dist;
    return [from[0] + (from[0] - toward[0]) * t, from[1] + (from[1] - toward[1]) * t];
  };
  out[0] = grow(out[0], out[1]);
  const last = out.length - 1;
  out[last] = grow(out[last], out[last - 1]);
  return out;
}

export function resampleCenterline(
  line: [number, number][],
  stepM = ROAD_SAMPLE_M,
  maxPoints = 80,
): [number, number][] {
  if (line.length < 2) return line.map((p) => [p[0], p[1]]);
  let length = 0;
  for (let i = 1; i < line.length; i++) {
    length += groundMeters(line[i - 1][0], line[i - 1][1], line[i][0], line[i][1]);
  }
  const step = length > stepM * (maxPoints - 1) ? length / (maxPoints - 1) : stepM;
  const out: [number, number][] = [[line[0][0], line[0][1]]];
  if (length < 0.5) {
    const last = line[line.length - 1];
    out.push([last[0], last[1]]);
    return out;
  }
  let next = step;
  let walked = 0;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1];
    const b = line[i];
    const dist = groundMeters(a[0], a[1], b[0], b[1]);
    if (dist < 0.05) continue;
    while (next <= walked + dist && out.length < maxPoints - 1) {
      const t = (next - walked) / dist;
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      next += step;
    }
    walked += dist;
  }
  const last = line[line.length - 1];
  const prev = out[out.length - 1];
  if (groundMeters(prev[0], prev[1], last[0], last[1]) > 0.4) out.push([last[0], last[1]]);
  return out;
}

function median3(a: number, b: number, c: number): number {
  if (a > b) return b > c ? b : (a > c ? c : a);
  return a > c ? a : (b > c ? c : b);
}

/** Interior median, plus an endpoint snap only when that end is a one-sample spike. */
export function lowPassElevations(zs: number[], runs: number[], maxGrade: number): number[] {
  if (zs.length < 3) return zs.slice();
  const out = zs.slice();
  for (let i = 1; i < zs.length - 1; i++) out[i] = median3(zs[i - 1], zs[i], zs[i + 1]);
  const startLimit = maxGrade * runs[0] + 0.05;
  const startJump = zs[0] - zs[1];
  const startRamp = zs[2] - zs[1];
  if (Math.abs(startJump) > startLimit && Math.abs(startJump) > Math.abs(startRamp) + startLimit) out[0] = zs[1];
  const end = zs.length - 1;
  const endLimit = maxGrade * runs[runs.length - 1] + 0.05;
  const endJump = zs[end] - zs[end - 1];
  const endRamp = zs[end - 2] - zs[end - 1];
  if (Math.abs(endJump) > endLimit && Math.abs(endJump) > Math.abs(endRamp) + endLimit) out[end] = zs[end - 1];
  return out;
}

function clampFrom(zs: number[], runs: number[], maxGrade: number, reverse: boolean): number[] {
  const out = zs.slice();
  const n = out.length;
  if (!reverse) {
    for (let i = 1; i < n; i++) {
      const limit = maxGrade * runs[i - 1];
      const dz = out[i] - out[i - 1];
      if (dz > limit) out[i] = out[i - 1] + limit;
      else if (dz < -limit) out[i] = out[i - 1] - limit;
    }
    return out;
  }
  for (let i = n - 2; i >= 0; i--) {
    const limit = maxGrade * runs[i];
    const dz = out[i] - out[i + 1];
    if (dz > limit) out[i] = out[i + 1] + limit;
    else if (dz < -limit) out[i] = out[i + 1] - limit;
  }
  return out;
}

/**
 * Average of a forward clamp and a backward clamp. Each pass is grade-limited,
 * and the average of two grade-limited profiles stays inside the same limit,
 * without preferring the direction the line was digitized.
 */
export function clampGradeProfile(samples: ProfileSample[], maxGrade: number): ProfileSample[] {
  if (samples.length < 2) return samples.map((s) => ({ ...s }));
  const runs: number[] = [];
  for (let i = 1; i < samples.length; i++) {
    runs.push(Math.max(0.5, groundMeters(samples[i - 1].lng, samples[i - 1].lat, samples[i].lng, samples[i].lat)));
  }
  const raw = samples.map((s) => s.z);
  const filtered = lowPassElevations(raw, runs, maxGrade);
  const forward = clampFrom(filtered, runs, maxGrade, false);
  const backward = clampFrom(filtered, runs, maxGrade, true);
  return samples.map((s, i) => ({ lng: s.lng, lat: s.lat, z: (forward[i] + backward[i]) / 2 }));
}

/** Sample, filter, and clamp. Null when the DEM cannot cover the line. */
export function smoothRoadProfile(
  line: [number, number][],
  sampleTrue: (lng: number, lat: number) => number | null,
  maxGrade: number,
  stepM = ROAD_SAMPLE_M,
  maxPoints = 80,
): ProfileSample[] | null {
  const pts = resampleCenterline(filletLine(line), stepM, maxPoints);
  if (pts.length < 2) return null;
  const raw = pts.map(([lng, lat]) => sampleTrue(lng, lat));
  let known = 0;
  for (const z of raw) if (z != null && Number.isFinite(z)) known += 1;
  if (known < 2 || known / pts.length < 0.6) return null;
  // 500 m keeps a real hill for the grade clamp. A tile-sized flat step is bridged.
  const draped = drapeElevations(
    pts.map(([lng, lat]) => ({ lng, lat })),
    raw,
    { spikeM: 500, maxHoldM: 45, plateauM: 100, stepM: 12 },
  );
  const samples: ProfileSample[] = [];
  for (let i = 0; i < pts.length; i++) {
    const z = draped[i];
    if (z == null || !Number.isFinite(z)) continue;
    samples.push({ lng: pts[i][0], lat: pts[i][1], z });
  }
  if (samples.length < 2) return null;
  return clampGradeProfile(samples, maxGrade);
}

/**
 * Pieces of a road the DEM can actually seat. A missing sample ends the run.
 * The gap is not filled, so a tile hole does not become a chord across the valley.
 */
export function coveredRoadRuns(
  line: [number, number][],
  sampleTrue: (lng: number, lat: number) => number | null,
  stepM = ROAD_SAMPLE_M,
  maxPoints = 80,
): ProfileSample[][] {
  const pts = resampleCenterline(filletLine(line), stepM, maxPoints);
  const runs: ProfileSample[][] = [];
  let run: ProfileSample[] = [];
  const flush = () => {
    if (run.length >= 2) runs.push(run);
    run = [];
  };
  for (const [lng, lat] of pts) {
    const z = sampleTrue(lng, lat);
    if (z == null || !Number.isFinite(z)) {
      flush();
      continue;
    }
    run.push({ lng, lat, z });
  }
  flush();
  return runs;
}

/**
 * A bridge deck is the chord between its abutments, plus a small clearance.
 * Holding the whole span at the higher end floats the low abutment.
 */
export function bridgeDeck(samples: ProfileSample[], clearanceM = 0.5): ProfileSample[] {
  if (samples.length < 2) return samples.map((sample) => ({ ...sample }));
  const z0 = samples[0].z;
  const z1 = samples[samples.length - 1].z;
  const last = samples.length - 1;
  return samples.map((sample, index) => ({
    lng: sample.lng,
    lat: sample.lat,
    z: z0 + (z1 - z0) * (index / last) + clearanceM,
  }));
}

/** Steepest drawn grade. Drawn relief is the true grade times exaggeration. */
export function maxDrawnGrade(samples: ProfileSample[], exaggeration: number): number {
  const ex = Number.isFinite(exaggeration) && exaggeration > 0 ? exaggeration : 1;
  let max = 0;
  for (let i = 1; i < samples.length; i++) {
    const run = groundMeters(samples[i - 1].lng, samples[i - 1].lat, samples[i].lng, samples[i].lat);
    if (run < 0.25) continue;
    const grade = (Math.abs(samples[i].z - samples[i - 1].z) * ex) / run;
    if (grade > max) max = grade;
  }
  return max;
}

/**
 * Split long segments so a ribbon chord cannot dive under the mesh between
 * the grade samples. Elevation is interpolated; the caller reseats afterward.
 */
export function densifyProfile(samples: ProfileSample[], stepM = 4): ProfileSample[] {
  if (samples.length < 2 || !(stepM > 0)) return samples.map((sample) => ({ ...sample }));
  const out: ProfileSample[] = [{ ...samples[0] }];
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1];
    const b = samples[i];
    const dist = groundMeters(a.lng, a.lat, b.lng, b.lat);
    const steps = Math.max(1, Math.ceil(dist / stepM));
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      out.push({
        lng: a.lng + (b.lng - a.lng) * t,
        lat: a.lat + (b.lat - a.lat) * t,
        z: a.z + (b.z - a.z) * t,
      });
    }
  }
  return out;
}

/**
 * Lift a graded centerline until the pavement and both edges sit above the
 * drawn mesh. A cross-slope or an unflattened ridge otherwise cuts a notch
 * straight through the ribbon.
 */
export function raiseProfileToTerrain(
  samples: ProfileSample[],
  sampleTrue: (lng: number, lat: number) => number | null,
  halfWidthM: number,
  clearM = ROAD_CLEAR_M,
): ProfileSample[] {
  if (samples.length < 2) return samples.map((sample) => ({ ...sample }));
  const line = samples.map((sample) => [sample.lng, sample.lat] as [number, number]);
  const left = halfWidthM > 0 ? offsetPolyline(line, halfWidthM) : line;
  const right = halfWidthM > 0 ? offsetPolyline(line, -halfWidthM) : line;
  return samples.map((sample, i) => {
    let z = sample.z;
    const probes: [number, number][] = [
      [sample.lng, sample.lat],
      left[i] ?? [sample.lng, sample.lat],
      right[i] ?? [sample.lng, sample.lat],
    ];
    for (const [lng, lat] of probes) {
      const terrain = sampleTrue(lng, lat);
      if (terrain == null || !Number.isFinite(terrain)) continue;
      z = Math.max(z, terrain + clearM);
    }
    return { lng: sample.lng, lat: sample.lat, z };
  });
}

export function offsetProfile(samples: ProfileSample[], meters: number): ProfileSample[] {
  const shifted = offsetPolyline(samples.map((s) => [s.lng, s.lat]), meters);
  return samples.map((s, i) => ({ lng: shifted[i][0], lat: shifted[i][1], z: s.z }));
}

/**
 * One quad per segment. A single polygon for the whole road fills the loops
 * where a corner's offsets cross, which reads as a slab much wider than the street.
 */
export function ribbonQuads(
  samples: ProfileSample[],
  halfWidthM: number,
  exaggeration: number,
  liftM = ROAD_LIFT_M,
): [number, number, number][][] {
  if (samples.length < 2 || halfWidthM <= 0) return [];
  const ex = Number.isFinite(exaggeration) && exaggeration > 0 ? exaggeration : 1;
  const left = offsetPolyline(samples.map((s) => [s.lng, s.lat]), halfWidthM);
  const right = offsetPolyline(samples.map((s) => [s.lng, s.lat]), -halfWidthM);
  const quads: [number, number, number][][] = [];
  for (let i = 1; i < samples.length; i++) {
    const z0 = samples[i - 1].z * ex + liftM;
    const z1 = samples[i].z * ex + liftM;
    quads.push([
      [left[i - 1][0], left[i - 1][1], z0],
      [left[i][0], left[i][1], z1],
      [right[i][0], right[i][1], z1],
      [right[i - 1][0], right[i - 1][1], z0],
      [left[i - 1][0], left[i - 1][1], z0],
    ]);
  }
  return quads;
}

/** Closed ring, left side then right side, z = true elevation × exaggeration + lift. */
export function ribbonRing(
  samples: ProfileSample[],
  halfWidthM: number,
  exaggeration: number,
  liftM = ROAD_LIFT_M,
): [number, number, number][] | null {
  if (samples.length < 2 || halfWidthM <= 0) return null;
  const ex = Number.isFinite(exaggeration) && exaggeration > 0 ? exaggeration : 1;
  const left = offsetPolyline(samples.map((s) => [s.lng, s.lat]), halfWidthM);
  const right = offsetPolyline(samples.map((s) => [s.lng, s.lat]), -halfWidthM);
  const ring: [number, number, number][] = [];
  for (let i = 0; i < samples.length; i++) {
    ring.push([left[i][0], left[i][1], samples[i].z * ex + liftM]);
  }
  for (let i = samples.length - 1; i >= 0; i--) {
    ring.push([right[i][0], right[i][1], samples[i].z * ex + liftM]);
  }
  ring.push(ring[0]);
  return ring;
}

export function edgeSeats(samples: ProfileSample[], halfWidthM: number, exaggeration: number, liftM = ROAD_LIFT_M): EdgeSeat[] {
  const ex = Number.isFinite(exaggeration) && exaggeration > 0 ? exaggeration : 1;
  const left = offsetPolyline(samples.map((s) => [s.lng, s.lat]), halfWidthM);
  const right = offsetPolyline(samples.map((s) => [s.lng, s.lat]), -halfWidthM);
  const out: EdgeSeat[] = [];
  for (let i = 0; i < samples.length; i++) {
    const z = samples[i].z * ex + liftM;
    out.push({ lng: left[i][0], lat: left[i][1], z, side: 1 });
    out.push({ lng: right[i][0], lat: right[i][1], z, side: -1 });
  }
  return out;
}
