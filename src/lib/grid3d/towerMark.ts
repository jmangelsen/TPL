import { MODEL_NATIVE_HEIGHT, type ModelKind } from './gltf';

/**
 * Screen-space member lines at the mapped height.
 * The vertical extent is the mapped height. The stroke is a pixel weight,
 * so a tower that is only a few pixels tall stays a lattice instead of a dot.
 * Nothing here is taller or wider than the mesh it traces.
 */
export type MarkedTower = {
  position: [number, number, number];
  model: ModelKind | 'lattice' | 'monopole' | 'h-frame';
  scale: number;
  heading: number;
  color: [number, number, number, number];
};

export function towerMarks(row: MarkedTower): [number, number, number][][] {
  if (row.model !== 'lattice' && row.model !== 'monopole' && row.model !== 'h-frame') return [];
  const native = MODEL_NATIVE_HEIGHT[row.model];
  const scale = Number.isFinite(row.scale) && row.scale > 0 ? row.scale : 1;
  const height = native * scale;
  const [lng, lat, z] = row.position;
  const yaw = (row.heading * Math.PI) / 180;
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  const at = (x: number, y: number, zz: number): [number, number, number] => {
    const east = (x * cos - y * sin) * scale;
    const north = (x * sin + y * cos) * scale;
    const latRad = (lat * Math.PI) / 180;
    return [
      lng + east / (111320 * Math.max(0.2, Math.cos(latRad))),
      lat + north / 110540,
      z + zz,
    ];
  };
  if (row.model === 'h-frame') {
    const arm = height * 0.93;
    return [
      [at(-5.4, 0, 0), at(-5.4, 0, height)],
      [at(5.4, 0, 0), at(5.4, 0, height)],
      [at(-9, 0, arm), at(9, 0, arm)],
      [at(-5.4, 0, height * 0.42), at(5.4, 0, height * 0.62)],
      [at(5.4, 0, height * 0.42), at(-5.4, 0, height * 0.62)],
    ];
  }
  if (row.model === 'monopole') {
    return [
      [at(0, 0, 0), at(0, 0, height)],
      [at(-4.1, 0, height * 0.9), at(4.1, 0, height * 0.9)],
      [at(-4.1, 0, height * 0.78), at(4.1, 0, height * 0.78)],
    ];
  }
  const arm = height * 0.84;
  return [
    [at(-4.2, -4.2, 0), at(-1.2, -1.2, height)],
    [at(4.2, -4.2, 0), at(1.2, -1.2, height)],
    [at(4.2, 4.2, 0), at(1.2, 1.2, height)],
    [at(-4.2, 4.2, 0), at(-1.2, 1.2, height)],
    [at(-11, 0, arm), at(11, 0, arm)],
    [at(-2.7, -2.7, height * 0.5), at(2.7, -2.7, height * 0.5), at(2.7, 2.7, height * 0.5), at(-2.7, 2.7, height * 0.5), at(-2.7, -2.7, height * 0.5)],
    [at(-4.2, -4.2, height * 0.22), at(4.2, -4.2, height * 0.68)],
    [at(4.2, -4.2, height * 0.22), at(-4.2, -4.2, height * 0.68)],
    [at(-4.2, 4.2, height * 0.22), at(4.2, 4.2, height * 0.68)],
    [at(4.2, 4.2, height * 0.22), at(-4.2, 4.2, height * 0.68)],
  ];
}

/** A member line that jumps across the map is a bad seat, not a tower. Drop it. */
export function markStaysLocal(path: [number, number, number][]): boolean {
  if (path.length < 2) return false;
  let minLng = Infinity;
  let maxLng = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;
  for (const [lng, lat, z] of path) {
    if (!Number.isFinite(lng) || !Number.isFinite(lat) || !Number.isFinite(z)) return false;
    if (Math.abs(lng) > 180 || Math.abs(lat) > 90) return false;
    minLng = Math.min(minLng, lng);
    maxLng = Math.max(maxLng, lng);
    minLat = Math.min(minLat, lat);
    maxLat = Math.max(maxLat, lat);
  }
  return maxLng - minLng < 0.002 && maxLat - minLat < 0.002;
}
