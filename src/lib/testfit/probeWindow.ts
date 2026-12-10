import type { LonLat } from './footprint';

/** Equatorial Web Mercator meters per pixel at zoom 0. */
const METERS_PER_PIXEL_Z0 = 156543.03392804097;
const MILES_PER_METER = 1 / 1609.344;

/**
 * Ground radius covered by a square MapLibre viewport.
 * querySourceFeatures only returns tiles that intersect this box, so the
 * search window cannot be wider than this radius at the probe zoom.
 */
export function viewportRadiusMiles(lat: number, sizePx: number, zoom: number): number {
  const clampedLat = Math.max(-85, Math.min(85, lat));
  const metersPerPixel = (METERS_PER_PIXEL_Z0 * Math.cos((clampedLat * Math.PI) / 180)) / 2 ** zoom;
  return (sizePx * metersPerPixel) / 2 * MILES_PER_METER;
}

function offsetMiles(origin: LonLat, miles: number, bearingDeg: number): LonLat {
  const rad = (bearingDeg * Math.PI) / 180;
  const north = Math.cos(rad) * miles;
  const east = Math.sin(rad) * miles;
  const dLat = north / 69;
  const cos = Math.cos((origin[1] * Math.PI) / 180);
  const dLng = east / (69 * Math.max(0.2, Math.abs(cos)));
  return [origin[0] + dLng, origin[1] + dLat];
}

/**
 * Probe centers whose viewports together cover `radiusMiles`.
 * One center when the map already covers the radius. Otherwise the origin
 * plus eight compass offsets, which is enough when the viewport is at least
 * half the search radius (the test-fit probe is).
 */
export function probeCenters(origin: LonLat, radiusMiles: number, viewRadiusMiles: number): LonLat[] {
  if (!(radiusMiles > 0)) return [origin];
  if (!(viewRadiusMiles > 0) || viewRadiusMiles + 0.5 >= radiusMiles) return [origin];
  const reach = radiusMiles - viewRadiusMiles * 0.72;
  if (reach <= 1) return [origin];
  const centers: LonLat[] = [origin];
  for (const bearing of [0, 45, 90, 135, 180, 225, 270, 315]) {
    centers.push(offsetMiles(origin, reach, bearing));
  }
  return centers;
}
