/**
 * Co-located transmission towers become one structure.
 *
 * OSM often drops a tower node per circuit where two lines share a corridor,
 * 5–14 m apart. The clash checker treats anything inside `towerOverlapM`
 * (14 m) as an overlap. Those pairs are one multi-circuit structure: keep
 * the highest-voltage tower, snap the other circuits' span ends onto it,
 * and drop the span that only joined the pair. A cluster is a star — every
 * dropped tower is within the merge distance of the anchor — so a line of
 * towers spaced along the right-of-way does not collapse.
 */

import type { SpanDraft, TowerDraft } from './assemble';
import { guardSpanClearance } from './conductors';
import { haversineM, polylineLengthM, type LngLat } from './geo';
import type { TerrainFn } from '../seating';
import { MIN_CATENARY_SPAN_M } from './towerHeight';

/** Matches `towerOverlapM` in config/clash-thresholds.json. */
export const COLOCATED_TOWER_M = 14;

export type TowerMerge = {
  towers: TowerDraft[];
  spans: SpanDraft[];
  /** Towers removed because they shared a structure with another. */
  merged: number;
};

function prefer(a: TowerDraft, b: TowerDraft): boolean {
  const va = a.voltageKv ?? -1;
  const vb = b.voltageKv ?? -1;
  if (va !== vb) return va > vb;
  if (a.heightM !== b.heightM) return a.heightM > b.heightM;
  return a.id < b.id;
}

export function mergeColocatedTowers(
  towers: TowerDraft[],
  spans: SpanDraft[],
  withinM = COLOCATED_TOWER_M,
): TowerMerge {
  const poles = towers.filter((tower) => tower.power !== 'tower');
  const rows = towers.filter((tower) => tower.power === 'tower');
  // Longitude degrees shrink with latitude, so a 14 m pair can sit two
  // latitude-sized cells apart. Search two cells out.
  const cell = withinM / 111320;
  const buckets = new Map<string, number[]>();
  const keyOf = (lng: number, lat: number) => `${Math.floor(lng / cell)}:${Math.floor(lat / cell)}`;
  rows.forEach((tower, index) => {
    const key = keyOf(tower.lng, tower.lat);
    const list = buckets.get(key);
    if (list) list.push(index);
    else buckets.set(key, [index]);
  });

  const neigh: number[][] = rows.map(() => []);
  for (let i = 0; i < rows.length; i++) {
    const gx = Math.floor(rows[i].lng / cell);
    const gy = Math.floor(rows[i].lat / cell);
    for (let dx = -2; dx <= 2; dx++) {
      for (let dy = -2; dy <= 2; dy++) {
        const list = buckets.get(`${gx + dx}:${gy + dy}`);
        if (!list) continue;
        for (const j of list) {
          if (j <= i) continue;
          const d = haversineM([rows[i].lng, rows[i].lat], [rows[j].lng, rows[j].lat]);
          if (d < withinM) {
            neigh[i].push(j);
            neigh[j].push(i);
          }
        }
      }
    }
  }

  const unused = new Set<number>();
  for (let i = 0; i < rows.length; i++) if (neigh[i].length) unused.add(i);
  const groups: number[][] = [];
  while (unused.size) {
    let best = -1;
    let bestScore = -1;
    for (const i of unused) {
      let score = 0;
      for (const j of neigh[i]) if (unused.has(j)) score += 1;
      if (
        score > bestScore
        || (score === bestScore && best >= 0 && prefer(rows[i], rows[best]))
      ) {
        bestScore = score;
        best = i;
      }
    }
    const group = [best];
    for (const j of neigh[best]) if (unused.has(j)) group.push(j);
    for (const index of group) unused.delete(index);
    groups.push(group);
  }

  const kept: TowerDraft[] = [];
  const snapFrom: { lng: number; lat: number; to: TowerDraft }[] = [];
  let merged = 0;
  const emit = (group: number[]) => {
    let winner = rows[group[0]];
    for (const index of group) if (prefer(rows[index], winner)) winner = rows[index];
    kept.push(winner);
    for (const index of group) {
      const tower = rows[index];
      if (tower === winner) continue;
      merged += 1;
      snapFrom.push({ lng: tower.lng, lat: tower.lat, to: winner });
    }
  };
  for (const group of groups) emit(group);
  for (let i = 0; i < rows.length; i++) if (!neigh[i].length) kept.push(rows[i]);

  const snapCell = 3 / 111320;
  const snapBuckets = new Map<string, { lng: number; lat: number; to: TowerDraft }[]>();
  for (const entry of snapFrom) {
    const key = `${Math.floor(entry.lng / snapCell)}:${Math.floor(entry.lat / snapCell)}`;
    const list = snapBuckets.get(key);
    if (list) list.push(entry);
    else snapBuckets.set(key, [entry]);
  }
  const snap = (point: LngLat): LngLat => {
    const gx = Math.floor(point[0] / snapCell);
    const gy = Math.floor(point[1] / snapCell);
    let best: { lng: number; lat: number; to: TowerDraft } | null = null;
    let bestD = 2.5;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const list = snapBuckets.get(`${gx + dx}:${gy + dy}`);
        if (!list) continue;
        for (const entry of list) {
          const d = haversineM(point, [entry.lng, entry.lat]);
          if (d < bestD) {
            bestD = d;
            best = entry;
          }
        }
      }
    }
    return best ? [best.to.lng, best.to.lat] : point;
  };

  const nextSpans: SpanDraft[] = [];
  for (const span of spans) {
    if (span.path.length < 2) continue;
    const start = snap(span.path[0]);
    const last = span.path.length - 1;
    const end = snap(span.path[last]);
    if (haversineM(start, end) < MIN_CATENARY_SPAN_M) continue;
    const unchanged = start[0] === span.path[0][0] && start[1] === span.path[0][1]
      && end[0] === span.path[last][0] && end[1] === span.path[last][1];
    if (unchanged) {
      nextSpans.push(span);
      continue;
    }
    const path = span.path.map((point, index) => (index === 0 ? start : index === last ? end : point));
    const lengthM = polylineLengthM(path);
    if (lengthM < MIN_CATENARY_SPAN_M) continue;
    nextSpans.push({ ...span, path, lengthM });
  }

  return { towers: [...kept, ...poles], spans: nextSpans, merged };
}

/** Merge corridor towers, then split any span whose chord clips a ridge. */
export function prepareTransmission(
  towers: TowerDraft[],
  spans: SpanDraft[],
  terrain: TerrainFn,
): { towers: TowerDraft[]; spans: SpanDraft[] } {
  const merged = mergeColocatedTowers(towers, spans);
  const ridge: TowerDraft[] = [];
  const guarded: SpanDraft[] = [];
  for (const span of merged.spans) {
    const piece = guardSpanClearance(span, terrain);
    guarded.push(...piece.spans);
    ridge.push(...piece.towers);
  }
  const seated = mergeColocatedTowers([...merged.towers, ...ridge], guarded);
  return { towers: seated.towers, spans: seated.spans };
}
