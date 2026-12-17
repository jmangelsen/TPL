/**
 * Far building footprints keep their corners. Dropping every Nth vertex
 * turns a block into a long sliver. Simplification may only run while the
 * ring still has its area. A ring that would collapse is drawn as itself,
 * or as its oriented box when the source ring is already degenerate.
 * A footprint is never discarded because it simplified badly.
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

function fromMeters(origin: [number, number], x: number, y: number): [number, number] {
  const lat = (origin[1] * Math.PI) / 180;
  return [origin[0] + x / (111320 * Math.cos(lat)), origin[1] + y / 110540];
}

function maxEdge(ring: [number, number][]): number {
  let longest = 0;
  for (let i = 1; i < ring.length; i++) longest = Math.max(longest, distM(ring[i - 1], ring[i]));
  if (ring.length > 2) longest = Math.max(longest, distM(ring[0], ring[ring.length - 1]));
  return longest;
}

/**
 * A generated ring stays inside the source footprint. Simplifying may join
 * two short sides into one longer side. It may not reach past the source box,
 * and the 6 m sliver pad is the only growth allowed on the short side.
 */
export function edgesWithinSource(source: [number, number][], generated: [number, number][]): boolean {
  if (generated.length < 2 || source.length < 2) return false;
  const src = boxSize(source);
  const gen = boxSize(generated);
  if (gen.long > Math.max(24, src.long * 1.15)) return false;
  return gen.short <= Math.max(8, src.short * 1.35);
}

/** The source ring is already too thin to extrude as itself. */
function degenerate(ring: [number, number][]): boolean {
  if (ring.length < 3) return true;
  const area = areaM2(ring);
  if (area < 6) return true;
  const box = boxSize(ring);
  return box.short < 1.5 && box.long > 20;
}

/** Simplification lost the footprint. The caller keeps the previous ring. */
function lostShape(source: [number, number][], verts: [number, number][]): boolean {
  if (verts.length < 3) return true;
  const original = areaM2(source);
  const area = areaM2(verts);
  if (!(area > 0) || area < original * 0.55) return true;
  const box = boxSize(verts);
  const src = boxSize(source);
  if (src.short > 4 && box.short < src.short * 0.35) return true;
  if (box.area > 30 && area / box.area < 0.08 && src.area > 0 && original / src.area > 0.2) return true;
  return false;
}

/** Oriented box of a ring that cannot be extruded. The short side stays at least 6 m. */
function footprintBox(open: [number, number][]): [number, number][] {
  const origin = open[0];
  const pts = open.map((point) => toMeters(origin, point));
  let ang = 0;
  let best = -1;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len > best) {
      best = len;
      ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
    }
  }
  const c = Math.cos(ang);
  const s = Math.sin(ang);
  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;
  for (const [x, y] of pts) {
    const u = x * c + y * s;
    const v = -x * s + y * c;
    minU = Math.min(minU, u);
    maxU = Math.max(maxU, u);
    minV = Math.min(minV, v);
    maxV = Math.max(maxV, v);
  }
  const cu = (minU + maxU) / 2;
  const cv = (minV + maxV) / 2;
  const du = Math.max(6, maxU - minU);
  const dv = Math.max(6, maxV - minV);
  const local: [number, number][] = [
    [-du / 2, -dv / 2],
    [du / 2, -dv / 2],
    [du / 2, dv / 2],
    [-du / 2, dv / 2],
  ];
  return local.map(([u, v]) => {
    const ru = cu + u;
    const rv = cv + v;
    return fromMeters(origin, ru * c - rv * s, ru * s + rv * c);
  });
}

/**
 * A ring the far LOD can extrude. Every input ring with a coordinate comes
 * back as a ring: the simplified outline, the original, or its oriented box.
 */
export function simplifyFootprint(ring: [number, number][], maxVerts: number): [number, number][] {
  const open = openRing(ring);
  if (open.length === 0) return [];
  if (maxEdge(open) > 400) return [];
  if (open.length < 3 || degenerate(open)) {
    const box = footprintBox(open);
    return edgesWithinSource(open, box) ? box : open.length >= 3 ? open : [];
  }
  const budget = Math.max(4, maxVerts);
  let verts = open;
  if (verts.length > budget) {
    let tol = 1.2;
    for (let pass = 0; pass < 7 && verts.length > budget; pass++) {
      const next = douglas(verts, tol);
      if (lostShape(open, next)) break;
      verts = next;
      tol *= 1.85;
    }
  }
  if (verts.length < 3 || lostShape(open, verts) || verts.length > budget || !edgesWithinSource(open, verts)) return open;
  return verts;
}
