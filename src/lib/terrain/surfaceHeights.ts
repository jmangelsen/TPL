/**
 * Shared elevation cleanup for water, pavement, and draped lines.
 * One bad sample must not become a wall, a spike, or a sheet past the real ring.
 */
import { haversineM } from '../grid3d/geo';
import { pointInRing, type LngLat } from '../seating';

export function median(values: number[]): number | null {
  const finite = values.filter((value) => Number.isFinite(value)).slice().sort((a, b) => a - b);
  if (!finite.length) return null;
  const mid = Math.floor(finite.length / 2);
  return finite.length % 2 === 1 ? finite[mid] : (finite[mid - 1] + finite[mid]) / 2;
}

/** One surface for a water body. Spikes farther than `spikeM` from the median are dropped. */
export function shorelineElevation(samples: (number | null)[], spikeM = 40): number | null {
  const finite = samples.filter((z): z is number => z != null && Number.isFinite(z) && z > -80 && z < 7000);
  if (!finite.length) return null;
  const mid = median(finite);
  if (mid == null) return null;
  const kept = finite.filter((z) => Math.abs(z - mid) <= spikeM);
  return median(kept.length ? kept : finite);
}

export type DrapeOptions = {
  /** A vertex this far off the bridge between its neighbors is dropped. */
  spikeM?: number;
  /** Unknown ends may copy the nearest real sample only this far. */
  maxHoldM?: number;
  /** A flat run at least this long, entered by a step, is a bad tile. */
  plateauM?: number;
  stepM?: number;
};

/**
 * Per-vertex heights. Gaps between two real samples become a slope.
 * A single sample is not copied down the rest of the line.
 * A long flat run that steps off the previous grade is bridged across,
 * which is the square plateau at a tile edge.
 */
/**
 * Filled rings cannot skip a vertex. A missing elevation ends the run, so the
 * next vertex does not chord across the gap and paint a triangle.
 */
export function solidPolygonRings(
  points: readonly { lng: number; lat: number; z: number | null }[],
  minCount = 3,
): { lng: number; lat: number; z: number }[][] {
  const runs: { lng: number; lat: number; z: number }[][] = [];
  let current: { lng: number; lat: number; z: number }[] = [];
  const flush = () => {
    if (current.length >= minCount) runs.push(current);
    current = [];
  };
  for (const point of points) {
    if (point.z == null || !Number.isFinite(point.z)) flush();
    else current.push({ lng: point.lng, lat: point.lat, z: point.z });
  }
  flush();
  return runs;
}

export function drapeElevations(
  points: { lng: number; lat: number }[],
  samples: (number | null)[],
  opts: DrapeOptions = {},
): (number | null)[] {
  const spikeM = opts.spikeM ?? 80;
  const maxHoldM = opts.maxHoldM ?? 40;
  const plateauM = opts.plateauM ?? 90;
  const stepM = opts.stepM ?? 8;
  const n = points.length;
  const zs: (number | null)[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const z = samples[i];
    zs[i] = z != null && Number.isFinite(z) && z > -500 && z < 9000 ? z : null;
  }
  const dist = cumulative(points);
  dropSpikes(zs, dist, spikeM);
  repairPlateaus(zs, dist, plateauM, stepM);
  interpolate(zs, dist, maxHoldM);
  return zs;
}

/**
 * Line vertices. A NaN or a needle becomes the slope between its neighbors
 * instead of a vertical spike. Nodata at the ends keeps the nearest real sample.
 */
export function cleanLineElevations(
  samples: (number | null)[],
  spikeM = 160,
  points?: { lng: number; lat: number }[],
): (number | null)[] {
  const located = points && points.length === samples.length
    ? points
    : samples.map((_, index) => ({ lng: index / 1000, lat: 0 }));
  return drapeElevations(located, samples, { spikeM, maxHoldM: 1e9, plateauM: 1e12, stepM: 1e9 });
}

/**
 * Outer rings are counter-clockwise, holes clockwise, islands their own parts.
 * A ring inside another is a hole. A ring inside a hole is an island.
 * Nothing here builds a bounding box or a convex hull.
 */
export function waterParts(rings: LngLat[][]): LngLat[][][] {
  const cleaned = rings.map(cleanRing).filter((ring) => Math.abs(ringArea(ring)) > 1e-14);
  const n = cleaned.length;
  if (!n) return [];
  const area = cleaned.map((ring) => Math.abs(ringArea(ring)));
  const parent: (number | null)[] = new Array(n).fill(null);
  for (let i = 0; i < n; i++) {
    const [lng, lat] = centroid(cleaned[i]);
    let best = -1;
    let bestArea = Infinity;
    for (let j = 0; j < n; j++) {
      if (i === j || area[j] <= area[i]) continue;
      if (!pointInRing(lng, lat, cleaned[j])) continue;
      if (area[j] < bestArea) {
        bestArea = area[j];
        best = j;
      }
    }
    parent[i] = best >= 0 ? best : null;
  }
  const children: number[][] = cleaned.map(() => []);
  for (let i = 0; i < n; i++) {
    const owner = parent[i];
    if (owner != null) children[owner].push(i);
  }
  const depth = new Array<number>(n).fill(0);
  const roots = cleaned.map((_, index) => index).filter((index) => parent[index] == null);
  for (const root of roots) {
    const walk = [root];
    while (walk.length) {
      const index = walk.pop() as number;
      for (const child of children[index]) {
        depth[child] = depth[index] + 1;
        walk.push(child);
      }
    }
  }
  const parts: LngLat[][][] = [];
  for (let i = 0; i < n; i++) {
    if (depth[i] % 2 !== 0) continue;
    const part: LngLat[][] = [orient(cleaned[i], true)];
    for (const child of children[i]) {
      if (depth[child] % 2 === 1) part.push(orient(cleaned[child], false));
    }
    parts.push(part);
  }
  return parts;
}

export function ringArea(ring: LngLat[]): number {
  let area = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    area += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
  }
  return area / 2;
}

function cumulative(points: { lng: number; lat: number }[]): number[] {
  const dist = new Array<number>(points.length).fill(0);
  for (let i = 1; i < points.length; i++) {
    dist[i] = dist[i - 1] + haversineM([points[i - 1].lng, points[i - 1].lat], [points[i].lng, points[i].lat]);
  }
  return dist;
}

function dropSpikes(zs: (number | null)[], dist: number[], spikeM: number): void {
  const original = zs.slice();
  const interior = new Set<number>();
  for (let i = 0; i < zs.length; i++) {
    if (original[i] == null) continue;
    const prev = previousFinite(original, i);
    const next = nextFinite(original, i);
    if (prev == null || next == null) continue;
    const span = dist[next] - dist[prev] || 1;
    const t = (dist[i] - dist[prev]) / span;
    const bridge = (original[prev] as number) + ((original[next] as number) - (original[prev] as number)) * t;
    if (Math.abs((original[i] as number) - bridge) > spikeM) {
      zs[i] = null;
      interior.add(i);
    }
  }
  for (let i = 0; i < zs.length; i++) {
    if (zs[i] == null || interior.has(i)) continue;
    const prev = previousFinite(zs, i);
    const next = nextFinite(zs, i);
    if (prev != null && next != null) continue;
    const ref = prev ?? next;
    if (ref == null) continue;
    const jump = Math.abs((zs[i] as number) - (zs[ref] as number));
    const gap = Math.abs(dist[i] - dist[ref]);
    // A long run can climb more than spikeM without being a needle.
    if (jump > spikeM && jump > Math.max(gap, 1) * 1.2) zs[i] = null;
  }
}

function repairPlateaus(zs: (number | null)[], dist: number[], plateauM: number, stepM: number): void {
  const n = zs.length;
  let i = 0;
  while (i < n) {
    if (zs[i] == null) {
      i += 1;
      continue;
    }
    let j = i + 1;
    while (j < n && zs[j] != null && Math.abs((zs[j] as number) - (zs[i] as number)) < 0.35) j += 1;
    const runM = dist[j - 1] - dist[i];
    if (runM >= plateauM && j - i >= 3) {
      const before = i > 0 && zs[i - 1] != null ? (zs[i - 1] as number) : null;
      const after = j < n && zs[j] != null ? (zs[j] as number) : null;
      const stepIn = before == null ? 0 : Math.abs((zs[i] as number) - before);
      const stepOut = after == null ? 0 : Math.abs((zs[j - 1] as number) - after);
      if (before != null && after != null && (stepIn >= stepM || stepOut >= stepM)) {
        const d0 = dist[i - 1];
        const d1 = dist[j];
        const mid = Math.floor((i + j - 1) / 2);
        const span = d1 - d0 || 1;
        const expected = before + (after - before) * ((dist[mid] - d0) / span);
        // A short hill sits on a flat grade. A bad tile sits off the slope between its sides.
        if (Math.abs((zs[i] as number) - expected) >= stepM) {
          for (let k = i; k < j; k++) {
            const t = Math.min(1, Math.max(0, (dist[k] - d0) / span));
            zs[k] = before + (after - before) * t;
          }
        }
      } else if (before != null && after == null && stepIn >= stepM && sloped(zs, i - 1, -1)) {
        for (let k = i; k < j; k++) zs[k] = before;
      } else if (after != null && before == null && stepOut >= stepM && sloped(zs, j, 1)) {
        for (let k = i; k < j; k++) zs[k] = after;
      }
    }
    i = Math.max(j, i + 1);
  }
}

function sloped(zs: (number | null)[], index: number, dir: 1 | -1): boolean {
  const a = zs[index];
  const b = zs[index + dir];
  if (a == null || b == null) return false;
  return Math.abs(a - b) >= 1;
}

function interpolate(zs: (number | null)[], dist: number[], maxHoldM: number): void {
  const known: number[] = [];
  for (let i = 0; i < zs.length; i++) if (zs[i] != null) known.push(i);
  if (!known.length) return;
  if (known.length === 1) {
    const only = known[0];
    for (let i = 0; i < zs.length; i++) {
      if (Math.abs(dist[i] - dist[only]) <= maxHoldM) zs[i] = zs[only];
    }
    return;
  }
  for (let k = 0; k < known.length - 1; k++) {
    const i0 = known[k];
    const i1 = known[k + 1];
    const z0 = zs[i0] as number;
    const z1 = zs[i1] as number;
    const span = dist[i1] - dist[i0] || 1;
    for (let i = i0 + 1; i < i1; i++) {
      const t = (dist[i] - dist[i0]) / span;
      zs[i] = z0 + (z1 - z0) * t;
    }
  }
  const first = known[0];
  const last = known[known.length - 1];
  for (let i = 0; i < first; i++) {
    if (dist[first] - dist[i] <= maxHoldM) zs[i] = zs[first];
  }
  for (let i = last + 1; i < zs.length; i++) {
    if (dist[i] - dist[last] <= maxHoldM) zs[i] = zs[last];
  }
}

function previousFinite(zs: (number | null)[], index: number): number | null {
  for (let i = index - 1; i >= 0; i--) if (zs[i] != null) return i;
  return null;
}

function nextFinite(zs: (number | null)[], index: number): number | null {
  for (let i = index + 1; i < zs.length; i++) if (zs[i] != null) return i;
  return null;
}

function cleanRing(ring: LngLat[]): LngLat[] {
  const out: LngLat[] = [];
  for (const point of ring) {
    if (!Number.isFinite(point[0]) || !Number.isFinite(point[1])) continue;
    const prev = out[out.length - 1];
    if (prev && prev[0] === point[0] && prev[1] === point[1]) continue;
    out.push([point[0], point[1]]);
  }
  if (out.length >= 3) {
    const first = out[0];
    const last = out[out.length - 1];
    if (first[0] !== last[0] || first[1] !== last[1]) out.push([first[0], first[1]]);
  }
  return out.length >= 4 ? out : [];
}

function centroid(ring: LngLat[]): LngLat {
  let x = 0;
  let y = 0;
  const limit = Math.max(1, ring.length - 1);
  for (let i = 0; i < limit; i++) {
    x += ring[i][0];
    y += ring[i][1];
  }
  return [x / limit, y / limit];
}

function orient(ring: LngLat[], ccw: boolean): LngLat[] {
  const positive = ringArea(ring) > 0;
  const source = positive === ccw ? ring : ring.slice().reverse();
  return source.map((point) => [point[0], point[1]]);
}
