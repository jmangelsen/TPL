/**
 * Shared terrain seating for a building or plant footprint.
 *
 * padElev is the highest DEM sample under the footprint, so the floor sits on
 * a graded pad and the hillside does not poke through it.
 * skirtDepth is how far that pad stands above the lowest sample. A skirt of
 * that depth closes the downhill gap so the model does not float.
 *
 * The PR #32 campus models can call the same function. A sampler that cannot
 * answer a point returns null for that point; those points are skipped. The
 * function returns null only when every sample is missing.
 */

export type LngLat = [number, number];

export type DemSampler = (lng: number, lat: number) => number | null;

export type SeatResult = {
  padElev: number;
  skirtDepth: number;
};

export function seatFootprint(footprint: LngLat[], demSampler: DemSampler): SeatResult | null {
  if (footprint.length < 3) return null;
  const heights: number[] = [];
  for (const [lng, lat] of sampleFootprint(footprint)) {
    const z = demSampler(lng, lat);
    if (z == null || !Number.isFinite(z)) continue;
    heights.push(z);
  }
  if (!heights.length) return null;
  let padElev = heights[0];
  let low = heights[0];
  for (const z of heights) {
    if (z > padElev) padElev = z;
    if (z < low) low = z;
  }
  return { padElev, skirtDepth: Math.max(0, padElev - low) };
}

/** A square ring around a point, side length in meters. Closed. */
export function squareFootprint(lng: number, lat: number, sideM: number): LngLat[] {
  const half = sideM / 2;
  const dLat = half / 110540;
  const dLng = half / (111320 * Math.cos((lat * Math.PI) / 180) || 1);
  return [
    [lng - dLng, lat - dLat],
    [lng + dLng, lat - dLat],
    [lng + dLng, lat + dLat],
    [lng - dLng, lat + dLat],
    [lng - dLng, lat - dLat],
  ];
}

function sampleFootprint(ring: LngLat[]): LngLat[] {
  const points: LngLat[] = [];
  for (const coord of ring) points.push(coord);
  let west = Infinity;
  let east = -Infinity;
  let south = Infinity;
  let north = -Infinity;
  for (const [lng, lat] of ring) {
    west = Math.min(west, lng);
    east = Math.max(east, lng);
    south = Math.min(south, lat);
    north = Math.max(north, lat);
  }
  for (let i = 0; i <= 3; i++) {
    for (let j = 0; j <= 3; j++) {
      const lng = west + ((east - west) * i) / 3;
      const lat = south + ((north - south) * j) / 3;
      if (pointInRing([lng, lat], ring)) points.push([lng, lat]);
    }
  }
  return points;
}

function pointInRing(point: LngLat, ring: LngLat[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    const intersect = (yi > point[1]) !== (yj > point[1])
      && point[0] < ((xj - xi) * (point[1] - yi)) / ((yj - yi) || 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}
