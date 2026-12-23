import type { PlacePower } from './localExtract';
import type { StructureKind } from '../grid3d/towerHeight';
import { POLE_SPAN_MIN_M } from '../grid3d/towerHeight';
import { MODEL_NATIVE_HEIGHT } from '../grid3d/gltf';
import { bearingDeg, haversineM, type LngLat } from '../grid3d/geo';
import { seatConductor } from '../grid3d/conductors';
import { conductorRgba, towerSteelRgba } from '../grid3d/styleAdapter';
import type { SpanDraft, TowerDraft } from '../grid3d/assemble';

const LOCAL_POLE_MIN_M = 12;

/** Distribution wood poles stay on the crossarm mesh. Transmission does not. */
export function isLocalDistributionSpan(span: { lengthM: number; voltageKv: number | null; kindA: string; kindB: string }): boolean {
  if (span.lengthM < LOCAL_POLE_MIN_M || span.lengthM >= POLE_SPAN_MIN_M) return false;
  if (span.voltageKv != null && span.voltageKv >= 69) return false;
  return span.kindA === 'monopole' || span.kindB === 'monopole';
}

export type SeatedStructure = {
  id: string;
  position: [number, number, number];
  model: StructureKind;
  scale: number;
  heading: number;
  color: [number, number, number, number];
  heightM: number;
};

export type SeatedWire = {
  path: [number, number, number][];
  color: [number, number, number, number];
  width: number;
};

/** Far structures dim. They are not dropped. */
export function structureAlpha(distanceM: number): number {
  if (!Number.isFinite(distanceM) || distanceM <= 0) return 255;
  const t = Math.min(1, distanceM / 40_000);
  return Math.round(255 * (1 - 0.55 * t));
}

function touches(span: SpanDraft, tower: TowerDraft): boolean {
  const ends = [span.path[0], span.path[span.path.length - 1]];
  return ends.some((end) => end && haversineM(end, [tower.lng, tower.lat]) < 40);
}

function headingFor(tower: TowerDraft, spans: SpanDraft[]): number {
  let best = 0;
  let bestD = 220;
  for (const span of spans) {
    const path = span.path;
    if (path.length < 2) continue;
    const pairs: [LngLat, LngLat][] = [
      [path[0], path[1]],
      [path[path.length - 1], path[path.length - 2]],
    ];
    for (const [tip, next] of pairs) {
      const d = haversineM([tower.lng, tower.lat], tip);
      if (d >= bestD) continue;
      bestD = d;
      if (tip[0] === next[0] && tip[1] === next[1]) continue;
      best = -bearingDeg([tower.lng, tower.lat], next);
    }
  }
  return best;
}

/**
 * Lattice towers, transmission poles, and their conductors.
 * Only nodes and spans already in the extract are seated. A missing terrain
 * sample skips that one structure. Nothing is invented to fill a gap.
 */
export function seatMappedStructures(
  power: PlacePower,
  terrain: (lng: number, lat: number) => number | null,
  center: LngLat,
): { structures: SeatedStructure[]; wires: SeatedWire[]; modeledIds: Set<string> } {
  const transmission = power.spans.filter((span) => !isLocalDistributionSpan(span));
  const structures: SeatedStructure[] = [];
  const modeledIds = new Set<string>();
  for (const tower of power.towers) {
    const linked = transmission.some((span) => touches(span, tower));
    if (tower.power === 'pole' && !linked) continue;
    const z = terrain(tower.lng, tower.lat);
    if (z == null) continue;
    const distance = haversineM([tower.lng, tower.lat], center);
    const alpha = structureAlpha(distance);
    const steel = towerSteelRgba(tower.voltageKv);
    const native = MODEL_NATIVE_HEIGHT[tower.kind];
    structures.push({
      id: tower.id,
      position: [tower.lng, tower.lat, z],
      model: tower.kind,
      scale: native > 0 ? tower.heightM / native : 1,
      heading: headingFor(tower, transmission),
      color: [steel[0], steel[1], steel[2], alpha],
      heightM: tower.heightM,
    });
    modeledIds.add(tower.id);
  }
  const wires: SeatedWire[] = [];
  for (const span of transmission) {
    const seated = seatConductor(span, terrain);
    if (!seated) continue;
    const mid = span.path[Math.floor(span.path.length / 2)] ?? span.path[0];
    const alpha = structureAlpha(mid ? haversineM(mid, center) : 0);
    const steel = conductorRgba(span.voltageKv);
    const color: [number, number, number, number] = [steel[0], steel[1], steel[2], alpha];
    const paths = [...seated.phases];
    if (seated.shield) paths.push(seated.shield);
    for (const path of paths) wires.push({ path, color, width: span.voltageKv != null && span.voltageKv >= 200 ? 0.45 : 0.32 });
  }
  return { structures, wires, modeledIds };
}
