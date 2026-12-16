/**
 * One mesh per building, and a stable choice of which buildings get
 * detailed walls. Parent and child tiles often carry the same footprint
 * with a slightly different ring. Drawing both is the flicker.
 */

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

function bounds(ring: [number, number][]): { minLng: number; maxLng: number; minLat: number; maxLat: number } {
  let minLng = Infinity;
  let maxLng = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;
  for (const point of ring) {
    minLng = Math.min(minLng, point[0]);
    maxLng = Math.max(maxLng, point[0]);
    minLat = Math.min(minLat, point[1]);
    maxLat = Math.max(maxLat, point[1]);
  }
  return { minLng, maxLng, minLat, maxLat };
}

function sameHouse(a: BuildingStamp, b: BuildingStamp): boolean {
  const ca = centroid(a.ring);
  const cb = centroid(b.ring);
  if (meters(ca, cb) > 3.5) return false;
  const ba = bounds(a.ring);
  const bb = bounds(b.ring);
  const pad = 0.00003;
  const inside = (p: [number, number], box: ReturnType<typeof bounds>) => p[0] >= box.minLng - pad
    && p[0] <= box.maxLng + pad
    && p[1] >= box.minLat - pad
    && p[1] <= box.maxLat + pad;
  return inside(ca, bb) && inside(cb, ba);
}

/**
 * One ring per house. A second copy is dropped only when its centroid lies
 * inside the other footprint, so a zoom-13 ring and its zoom-14 ring collapse
 * and the house next door does not. The higher zoom wins.
 */
export function uniqueBuildings<T extends BuildingStamp>(rows: readonly T[]): T[] {
  const pool = rows.filter((row) => row.ring.length >= 4);
  pool.sort((a, b) => b.zoom - a.zoom || b.ring.length - a.ring.length);
  const kept: T[] = [];
  const cells = new Map<string, T[]>();
  for (const row of pool) {
    const c = centroid(row.ring);
    const gx = Math.round(c[0] / CELL);
    const gy = Math.round(c[1] / CELL);
    let clash = false;
    for (let dx = -4; dx <= 4 && !clash; dx++) {
      for (let dy = -4; dy <= 4 && !clash; dy++) {
        const bucket = cells.get(`${gx + dx}:${gy + dy}`);
        if (!bucket) continue;
        for (const other of bucket) {
          if (sameHouse(row, other)) {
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
