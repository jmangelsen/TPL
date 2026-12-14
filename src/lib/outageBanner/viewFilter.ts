import booleanIntersects from '@turf/boolean-intersects';

export interface ViewBox {
  west: number;
  south: number;
  east: number;
  north: number;
}

/**
 * NWS alerts are nationwide. Keep one only when its zone crosses the viewport
 * or contains the map center. Other banner kinds are unchanged.
 */
export function nwsHitsView(
  event: { kind: string; areas: GeoJSON.Polygon[] },
  view: ViewBox,
  center: { lng: number; lat: number },
): boolean {
  if (event.kind !== 'nws') return true;
  if (!event.areas.length) return false;
  const rect: GeoJSON.Polygon = {
    type: 'Polygon',
    coordinates: [[
      [view.west, view.south],
      [view.east, view.south],
      [view.east, view.north],
      [view.west, view.north],
      [view.west, view.south],
    ]],
  };
  for (const area of event.areas) {
    if (ringContains(center.lng, center.lat, area.coordinates[0])) return true;
    try {
      if (booleanIntersects(rect, area)) return true;
    } catch {
      /* a broken ring does not count as local */
    }
  }
  return false;
}

function ringContains(lng: number, lat: number, ring: number[][]): boolean {
  if (!ring || ring.length < 3) return false;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const cross = (yi > lat) !== (yj > lat) && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi;
    if (cross) inside = !inside;
  }
  return inside;
}
