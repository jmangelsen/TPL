/**
 * The conductor the map draws: resampled span, catenary sag, then lifted to
 * the clearance floor. The clash checker probes terrain between these samples.
 */

import { sagMeters, spanElevations } from './catenary';
import { offsetPolyline, resamplePolyline, type LngLat } from './geo';
import type { SpanDraft } from './assemble';
import type { TerrainFn } from '../seating';

const CLEARANCE_M = 7;

export type SeatedConductor = {
  phases: [number, number, number][][];
  shield: [number, number, number][] | null;
  centerPath: [number, number, number][];
};

export function seatConductor(span: SpanDraft, terrain: TerrainFn): SeatedConductor | null {
  const samples = resamplePolyline(span.path, 24, 8, 48);
  if (samples.length < 2) return null;
  const ground = sampleGround(samples, terrain);
  if (!ground) return null;
  const sag = sagMeters(span.lengthM, span.voltageKv);
  const tSamples = samples.map((coord, index) => ({ t: index / (samples.length - 1), ground: ground[index] }));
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

function sampleGround(samples: LngLat[], terrain: TerrainFn): number[] | null {
  const raw = samples.map((coord) => terrain(coord[0], coord[1]));
  if (raw[0] == null || raw[raw.length - 1] == null) return null;
  const known: { index: number; z: number }[] = [];
  raw.forEach((z, index) => {
    if (z != null) known.push({ index, z });
  });
  return raw.map((z, index) => {
    if (z != null) return z;
    let prev = known[0];
    let next = known[known.length - 1];
    for (const point of known) {
      if (point.index <= index) prev = point;
      if (point.index >= index) {
        next = point;
        break;
      }
    }
    if (prev.index === next.index) return prev.z;
    const t = (index - prev.index) / (next.index - prev.index);
    return prev.z + (next.z - prev.z) * t;
  });
}
