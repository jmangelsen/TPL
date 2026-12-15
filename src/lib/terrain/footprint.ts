/**
 * Far building footprints keep their corners. Dropping every Nth vertex
 * turns a block into a long sliver, so this simplifies by distance and
 * refuses a ring that collapsed.
 */

function toMeters(origin: [number, number], point: [number, number]): [number, number] {
  const lat = (origin[1] * Math.PI) / 180;
  return [
    (point[0] - origin[0]) * 111320 * Math.cos(lat),
    (point[1] - origin[1]) * 110540,
  ];
}

function distM(a: [number, number], b: [number, number]): number {
  const [x, y] = toMeters(a, b);
  return Math.hypot(x, y);
}

function areaM2(ring: [number, number][]): number {
  if (ring.length < 3) return 0;
  const origin = ring[0];
  let sum = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = toMeters(origin, ring[i]);
    const b = toMeters(origin, ring[(i + 1) % ring.length]);
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(sum) / 2;
}

function boxSize(ring: [number, number][]): { short: number; long: number; area: number } {
  const origin = ring[0];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const point of ring) {
    const [x, y] = toMeters(origin, point);
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  const w = Math.max(0, maxX - minX);
  const h = Math.max(0, maxY - minY);
  return { short: Math.min(w, h), long: Math.max(w, h), area: w * h };
}

function openRing(ring: [number, number][]): [number, number][] {
  const out: [number, number][] = [];
  for (const point of ring) {
    if (!Number.isFinite(point[0]) || !Number.isFinite(point[1])) continue;
    const prev = out[out.length - 1];
    if (prev && distM(prev, point) < 0.35) continue;
    out.push([point[0], point[1]]);
  }
  if (out.length > 1 && distM(out[0], out[out.length - 1]) < 0.35) out.pop();
  return out;
}

function perpDist(p: [number, number], a: [number, number], b: [number, number], origin: [number, number]): number {
  const pp = toMeters(origin, p);
  const aa = toMeters(origin, a);
  const bb = toMeters(origin, b);
  const dx = bb[0] - aa[0];
  const dy = bb[1] - aa[1];
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return Math.hypot(pp[0] - aa[0], pp[1] - aa[1]);
  return Math.abs(dy * pp[0] - dx * pp[1] + bb[0] * aa[1] - bb[1] * aa[0]) / len;
}

function douglas(points: [number, number][], tol: number): [number, number][] {
  if (points.length <= 3) return points.slice();
  const origin = points[0];
  const keep = new Array<boolean>(points.length).fill(false);
  keep[0] = true;
  keep[points.length - 1] = true;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length) {
    const next = stack.pop();
    if (!next) break;
    const [start, end] = next;
    let max = 0;
    let at = -1;
    for (let i = start + 1; i < end; i++) {
      const d = perpDist(points[i], points[start], points[end], origin);
      if (d > max) {
        max = d;
        at = i;
      }
    }
    if (at >= 0 && max > tol) {
      keep[at] = true;
      stack.push([start, at], [at, end]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

function collapsed(source: [number, number][], verts: [number, number][]): boolean {
  const original = areaM2(source);
  const area = areaM2(verts);
  if (area < 6 || area < original * 0.55) return true;
  const box = boxSize(verts);
  if (box.short < 1.5 && box.long > 20) return true;
  const src = boxSize(source);
  if (src.short > 4 && box.short < src.short * 0.35) return true;
  if (box.area > 30 && area / box.area < 0.08 && src.area > 0 && original / src.area > 0.2) return true;
  return false;
}

/**
 * A ring the far LOD can extrude. `null` means the footprint was a sliver
 * or collapsed under simplification, so it should not be drawn.
 */
export function simplifyFootprint(ring: [number, number][], maxVerts: number): [number, number][] | null {
  const open = openRing(ring);
  if (open.length < 3) return null;
  const original = areaM2(open);
  if (original < 6) return null;
  const src = boxSize(open);
  if (src.short < 1.5 && src.long > 20) return null;
  const budget = Math.max(4, maxVerts);
  let verts = open;
  if (verts.length > budget) {
    let tol = 1.2;
    for (let pass = 0; pass < 7 && verts.length > budget; pass++) {
      const next = douglas(verts, tol);
      if (next.length < 3 || collapsed(open, next)) break;
      verts = next;
      tol *= 1.85;
    }
  }
  if (verts.length > budget && open.length <= 48) verts = open;
  if (verts.length < 3 || collapsed(open, verts)) {
    if (open.length <= 48 && !collapsed(open, open)) return open;
    const gentle = douglas(open, 2);
    if (gentle.length >= 3 && !collapsed(open, gentle)) return gentle;
    return null;
  }
  return verts;
}
