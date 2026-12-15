/**
 * One mesh per building, and a stable choice of which buildings get
 * detailed walls. Parent and child tiles often carry the same footprint
 * with a slightly different ring. Drawing both is the flicker.
 */

import { buildingTileKeyAt } from './buildingTiles';

export interface BuildingStamp {
  id: string | null;
  ring: [number, number][];
  zoom: number;
}

export interface NearCandidate {
  key: string;
  dist: number;
}

const CELL = 0.00004;

function centroid(ring: [number, number][]): [number, number] {
  let x = 0;
  let y = 0;
  const n = ring.length > 1 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1]
    ? ring.length - 1
    : ring.length;
  const count = Math.max(1, n);
  for (let i = 0; i < count; i++) {
    x += ring[i][0];
    y += ring[i][1];
  }
  return [x / count, y / count];
}

function meters(a: [number, number], b: [number, number]): number {
  const lat = ((a[1] + b[1]) / 2 * Math.PI) / 180;
  const dx = (b[0] - a[0]) * 111320 * Math.cos(lat);
  const dy = (b[1] - a[1]) * 110540;
  return Math.hypot(dx, dy);
}

/**
 * Keep a single ring per OSM id. A coarser ring is dropped when its tile
 * already has a zoom-14 footprint, and again when its centroid sits within
 * about a meter of a ring that was kept. The higher zoom wins.
 */
export function uniqueBuildings<T extends BuildingStamp>(rows: readonly T[]): T[] {
  const pool = rows.filter((row) => row.ring.length >= 4);
  const childTiles = new Set<string>();
  for (const row of pool) {
    if (row.zoom < 14) continue;
    const c = centroid(row.ring);
    childTiles.add(buildingTileKeyAt(c[0], c[1]));
  }
  const detailed = pool.filter((row) => {
    if (row.zoom >= 14) return true;
    const c = centroid(row.ring);
    return !childTiles.has(buildingTileKeyAt(c[0], c[1]));
  });
  detailed.sort((a, b) => b.zoom - a.zoom || b.ring.length - a.ring.length);
  const kept: T[] = [];
  const cells = new Map<string, T[]>();
  for (const row of detailed) {
    const c = centroid(row.ring);
    const gx = Math.round(c[0] / CELL);
    const gy = Math.round(c[1] / CELL);
    let clash = false;
    for (let dx = -1; dx <= 1 && !clash; dx++) {
      for (let dy = -1; dy <= 1 && !clash; dy++) {
        const bucket = cells.get(`${gx + dx}:${gy + dy}`);
        if (!bucket) continue;
        for (const other of bucket) {
          if (meters(c, centroid(other.ring)) <= 1.2) {
            clash = true;
            break;
          }
        }
      }
    }
    if (clash) continue;
    kept.push(row);
    const key = `${gx}:${gy}`;
    const list = cells.get(key);
    if (list) list.push(row);
    else cells.set(key, [row]);
  }
  return kept;
}

/**
 * Detailed walls stay on the buildings that already have them until those
 * buildings leave a wider radius. A one-meter camera jitter no longer swaps
 * the building on the cap boundary between two meshes.
 */
export function chooseNear<T extends NearCandidate>(
  items: readonly T[],
  radius: number,
  cap: number,
  previous: ReadonlySet<string>,
): T[] {
  const ranked = [...items].sort((a, b) => a.dist - b.dist);
  const outer = radius * 1.2;
  const stickyRank = cap + 24;
  const picked: T[] = [];
  const have = new Set<string>();
  ranked.forEach((item, index) => {
    if (picked.length >= cap) return;
    if (!previous.has(item.key) || item.dist > outer || index >= stickyRank) return;
    picked.push(item);
    have.add(item.key);
  });
  for (const item of ranked) {
    if (picked.length >= cap) break;
    if (have.has(item.key) || item.dist > radius) continue;
    picked.push(item);
    have.add(item.key);
  }
  return picked;
}
