import type { Feature, Polygon } from 'geojson';

export type LonLat = [number, number];

const M_PER_DEG_LAT = 111320;
const SQ_M_PER_ACRE = 4046.8564224;

export function footprintPolygon(center: LonLat, acres: number, rotationDeg: number): Polygon {
  const area = Math.max(acres, 0.25) * SQ_M_PER_ACRE;
  const half = Math.sqrt(area) / 2;
  const lat = (center[1] * Math.PI) / 180;
  const mPerDegLng = M_PER_DEG_LAT * Math.cos(lat);
  const rot = (rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);
  const corners: [number, number][] = [[-half, -half], [half, -half], [half, half], [-half, half]];
  const ring = corners.map(([x, y]) => {
    const xr = x * cos - y * sin;
    const yr = x * sin + y * cos;
    return [center[0] + xr / mPerDegLng, center[1] + yr / M_PER_DEG_LAT] as [number, number];
  });
  ring.push(ring[0]);
  return { type: 'Polygon', coordinates: [ring] };
}

export function footprintFeature(center: LonLat, acres: number, rotationDeg: number): Feature<Polygon> {
  return {
    type: 'Feature',
    properties: { acres, rotationDeg },
    geometry: footprintPolygon(center, acres, rotationDeg),
  };
}

export function nudge(center: LonLat, dir: 'n' | 's' | 'e' | 'w', meters = 80): LonLat {
  const lat = (center[1] * Math.PI) / 180;
  const dLat = meters / M_PER_DEG_LAT;
  const dLng = meters / (M_PER_DEG_LAT * Math.max(0.2, Math.cos(lat)));
  if (dir === 'n') return [center[0], center[1] + dLat];
  if (dir === 's') return [center[0], center[1] - dLat];
  if (dir === 'e') return [center[0] + dLng, center[1]];
  return [center[0] - dLng, center[1]];
}

/** Zoom where the square footprint is about 110px on a side. */
export function zoomForFootprint(lat: number, acres: number): number {
  const side = Math.sqrt(Math.max(acres, 1) * SQ_M_PER_ACRE);
  const mpp = side / 78;
  const z = Math.log2((156543.03392 * Math.cos((lat * Math.PI) / 180)) / mpp);
  if (!Number.isFinite(z)) return 14;
  return Math.max(11, Math.min(16, Math.round(z * 10) / 10));
}
