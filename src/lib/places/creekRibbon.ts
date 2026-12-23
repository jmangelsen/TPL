/**
 * Saint Vrain and the other mapped waterways are drawn as ground ribbons.
 * A wide pixel stroke spikes at every joint and the basemap centerline drifts
 * off the draped channel. These quads stay on the seated path.
 */

import { offsetPolyline } from '../terrain/cityStyle';
import type { LngLat } from '../grid3d/geo';

export type CreekPoint = [number, number, number];

export function creekHalfWidths(kind: string | null | undefined): { bank: number; channel: number } {
  if (kind === 'river') return { bank: 11, channel: 4.2 };
  if (kind === 'stream') return { bank: 6.5, channel: 2.4 };
  if (kind === 'canal') return { bank: 4.5, channel: 1.8 };
  if (kind === 'ditch' || kind === 'drain') return { bank: 3.2, channel: 1.2 };
  return { bank: 5, channel: 1.8 };
}

/** A miter at a sharp bend can shoot past the bank. Pull it back to the width. */
function clampOffset(line: [number, number][], offset: [number, number][], halfWidthM: number): [number, number][] {
  const limit = Math.abs(halfWidthM) * 1.35;
  return offset.map((point, i) => {
    const origin = line[i];
    const lat = ((origin[1] + point[1]) / 2) * Math.PI / 180;
    const dist = Math.hypot((point[0] - origin[0]) * 111320 * Math.cos(lat), (point[1] - origin[1]) * 110540);
    if (!(dist > limit) || dist < 0.01) return point;
    const t = limit / dist;
    return [origin[0] + (point[0] - origin[0]) * t, origin[1] + (point[1] - origin[1]) * t];
  });
}

/** Insert points so a long OSM chord can follow the creek bed. */
export function densifyLngLat(line: LngLat[], stepM = 4): LngLat[] {
  if (line.length < 2 || !(stepM > 0)) return line.map((point) => [point[0], point[1]]);
  const out: LngLat[] = [[line[0][0], line[0][1]]];
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1];
    const b = line[i];
    const lat = ((a[1] + b[1]) / 2) * Math.PI / 180;
    const dist = Math.hypot((b[0] - a[0]) * 111320 * Math.cos(lat), (b[1] - a[1]) * 110540);
    const steps = Math.max(1, Math.ceil(dist / stepM));
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  }
  return out;
}

/**
 * One quad per segment. Edge height follows the higher of the centerline and
 * the terrain under that bank, so a bank does not sink into the mesh and
 * throw a triangular spike.
 */
export function creekQuads(
  path: CreekPoint[],
  halfWidthM: number,
  terrain?: (lng: number, lat: number) => number | null,
  liftM = 0,
): CreekPoint[][] {
  if (path.length < 2 || !(halfWidthM > 0)) return [];
  const line = path.map((point) => [point[0], point[1]] as [number, number]);
  const left = clampOffset(line, offsetPolyline(line, halfWidthM), halfWidthM);
  const right = clampOffset(line, offsetPolyline(line, -halfWidthM), halfWidthM);
  const edgeZ = (index: number, lng: number, lat: number, centerZ: number) => {
    if (!terrain) return centerZ;
    const ground = terrain(lng, lat);
    if (ground == null || !Number.isFinite(ground)) return centerZ;
    return Math.max(centerZ, ground + liftM);
  };
  const quads: CreekPoint[][] = [];
  for (let i = 1; i < path.length; i++) {
    const z0 = path[i - 1][2];
    const z1 = path[i][2];
    quads.push([
      [left[i - 1][0], left[i - 1][1], edgeZ(i - 1, left[i - 1][0], left[i - 1][1], z0)],
      [left[i][0], left[i][1], edgeZ(i, left[i][0], left[i][1], z1)],
      [right[i][0], right[i][1], edgeZ(i, right[i][0], right[i][1], z1)],
      [right[i - 1][0], right[i - 1][1], edgeZ(i - 1, right[i - 1][0], right[i - 1][1], z0)],
      [left[i - 1][0], left[i - 1][1], edgeZ(i - 1, left[i - 1][0], left[i - 1][1], z0)],
    ]);
  }
  return quads;
}
