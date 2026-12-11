/**
 * The conductor the map draws: resampled span, catenary sag, then lifted to
 * the clearance floor. The clash checker probes terrain between these samples.
 */

import { sagMeters, spanElevations } from './catenary';
import { offsetPolyline, resamplePolyline } from './geo';
import type { SpanDraft } from './assemble';
import type { TerrainFn } from '../seating';

const CLEARANCE_M = 7;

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
  const z0 = terrain(start[0], start[1]);
  const z1 = terrain(end[0], end[1]);
  if (z0 == null || z1 == null) return null;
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
