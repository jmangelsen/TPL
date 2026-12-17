/**
 * The conductor the map draws: resampled span, catenary sag, then lifted to
 * the clearance floor. The clash checker probes terrain between these samples.
 */

import { sagMeters, spanElevations } from './catenary';
import { offsetPolyline, polylineLengthM, resamplePolyline, type LngLat } from './geo';
import type { SpanDraft, TowerDraft } from './assemble';
import type { TerrainFn } from '../seating';
import { attachmentFraction } from './towerHeight';

const CLEARANCE_M = 7;
const RIDGE_LEG_M = 40;
const RIDGE_DEPTH = 4;

export type SeatedConductor = {
  phases: [number, number, number][][];
  shield: [number, number, number][] | null;
  centerPath: [number, number, number][];
};

export function seatConductor(span: SpanDraft, terrain: TerrainFn, sampleM = 24): SeatedConductor | null {
  // Sag stays in true meters, the same space as tower height. The ground the
  // chord hangs from is already the drawn (exaggerated) elevation, so scaling
  // sag by exaggeration again would drop the wire into an arch.
  const coarse = sampleM >= 64;
  const samples = resamplePolyline(span.path, sampleM, coarse ? 4 : 8, coarse ? 10 : 48);
  if (samples.length < 2 || span.path.length < 2) return null;
  const start = span.path[0];
  const end = span.path[span.path.length - 1];
  let z0 = terrain(start[0], start[1]);
  let z1 = terrain(end[0], end[1]);
  // One missing sample used to drop the whole span, which drew the 230 kV line as dashes.
  if (z0 == null) z0 = z1;
  if (z1 == null) z1 = z0;
  if (z0 == null || z1 == null) {
    const mid = samples[Math.floor(samples.length / 2)];
    const held = mid ? terrain(mid[0], mid[1]) : null;
    if (held == null) return null;
    z0 = held;
    z1 = held;
  }
  const sag = sagMeters(span.lengthM, span.voltageKv);
  const tSamples = samples.map((_, index) => {
    const t = index / (samples.length - 1);
    return { t, ground: z0 + (z1 - z0) * t };
  });
  const phaseZ = spanElevations({
    samples: tSamples,
    h1: span.h1,
    h2: span.h2,
    spanM: span.lengthM,
    sagM: sag,
    clearanceM: CLEARANCE_M,
  });
  const center = samples.map((coord, index) => [coord[0], coord[1], phaseZ[index]] as [number, number, number]);
  const phases = [-span.spacingM, 0, span.spacingM].map((lateral) => {
    const shifted = offsetPolyline(samples, lateral);
    return shifted.map((coord, index) => [coord[0], coord[1], phaseZ[index]] as [number, number, number]);
  });
  let shield: [number, number, number][] | null = null;
  if (span.shield1 != null && span.shield2 != null) {
    const shieldZ = spanElevations({
      samples: tSamples,
      h1: span.shield1,
      h2: span.shield2,
      spanM: span.lengthM,
      sagM: sag * 0.35,
      clearanceM: CLEARANCE_M,
    });
    shield = samples.map((coord, index) => [coord[0], coord[1], shieldZ[index]]);
  }
  return { phases, shield, centerPath: center };
}

export type GuardedSpan = { spans: SpanDraft[]; towers: TowerDraft[] };

/**
 * A chord that dips under the ridge is a missing tower, not a draped wire.
 * Insert a tower at the sample with the worst clearance deficit and split
 * the span. Recurse until each chord clears, or the pieces are too short.
 */
export function guardSpanClearance(span: SpanDraft, terrain: TerrainFn, depth = 0): GuardedSpan {
  if (depth >= RIDGE_DEPTH || span.lengthM < RIDGE_LEG_M * 2 || span.path.length < 2) {
    return { spans: [span], towers: [] };
  }
  const samples = resamplePolyline(span.path, 30, 8, 48);
  const grounds = samples.map((point) => terrain(point[0], point[1]));
  if (grounds.some((ground) => ground == null)) return { spans: [span], towers: [] };
  const known = grounds as number[];
  const g0 = known[0];
  const g1 = known[known.length - 1];
  const n = samples.length;
  const sag = sagMeters(span.lengthM, span.voltageKv);
  const tSamples = samples.map((_, index) => {
    const t = index / (n - 1);
    return { t, ground: g0 + (g1 - g0) * t };
  });
  const wireZ = spanElevations({
    samples: tSamples,
    h1: span.h1,
    h2: span.h2,
    spanM: span.lengthM,
    sagM: sag,
    clearanceM: CLEARANCE_M,
  });
  let worst = 0;
  let worstI = -1;
  for (let i = 1; i < n - 1; i++) {
    const along = (i / (n - 1)) * span.lengthM;
    if (along < RIDGE_LEG_M || span.lengthM - along < RIDGE_LEG_M) continue;
    const deficit = known[i] + CLEARANCE_M - wireZ[i];
    if (deficit > worst) {
      worst = deficit;
      worstI = i;
    }
  }
  if (worstI < 0 || worst < 0.5) return { spans: [span], towers: [] };
  const leftPath = samples.slice(0, worstI + 1);
  const rightPath = samples.slice(worstI);
  if (polylineLengthM(leftPath) < RIDGE_LEG_M || polylineLengthM(rightPath) < RIDGE_LEG_M) {
    return { spans: [span], towers: [] };
  }
  const at = samples[worstI];
  const attach = Math.max(8, (span.h1 + span.h2) / 2);
  const fraction = attachmentFraction(span.kindA);
  const tower: TowerDraft = {
    id: `ridge-${span.id}-${depth}-${worstI}`,
    osmId: 0,
    lng: at[0],
    lat: at[1],
    power: 'tower',
    kind: span.kindA,
    heightM: fraction > 0 ? attach / fraction : attach,
    heightEstimated: true,
    voltageKv: span.voltageKv,
    design: null,
    sourceDate: null,
  };
  const shieldMid = span.shield1 != null && span.shield2 != null ? (span.shield1 + span.shield2) / 2 : null;
  const left = childSpan(span, `${span.id}~a${depth}`, leftPath, span.h1, attach, span.shield1, shieldMid, span.kindA, span.kindA);
  const right = childSpan(span, `${span.id}~b${depth}`, rightPath, attach, span.h2, shieldMid, span.shield2, span.kindA, span.kindB);
  const a = guardSpanClearance(left, terrain, depth + 1);
  const b = guardSpanClearance(right, terrain, depth + 1);
  return { spans: [...a.spans, ...b.spans], towers: [tower, ...a.towers, ...b.towers] };
}

function childSpan(
  span: SpanDraft,
  id: string,
  path: LngLat[],
  h1: number,
  h2: number,
  shield1: number | null,
  shield2: number | null,
  kindA: SpanDraft['kindA'],
  kindB: SpanDraft['kindB'],
): SpanDraft {
  return {
    ...span,
    id,
    path,
    lengthM: polylineLengthM(path),
    h1,
    h2,
    shield1,
    shield2,
    kindA,
    kindB,
  };
}
