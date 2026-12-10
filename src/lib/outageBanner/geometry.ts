import bbox from '@turf/bbox';

export type LngLatBounds = [[number, number], [number, number]];

export function asPolygons(geometry: GeoJSON.Geometry | null | undefined): GeoJSON.Polygon[] {
  if (!geometry) return [];
  if (geometry.type === 'Polygon') return [geometry];
  if (geometry.type === 'MultiPolygon') {
    return geometry.coordinates.map((coordinates) => ({ type: 'Polygon', coordinates }));
  }
  if (geometry.type === 'GeometryCollection') {
    return geometry.geometries.flatMap((g) => asPolygons(g));
  }
  return [];
}

export function asLines(geometry: GeoJSON.Geometry | null | undefined): GeoJSON.LineString[] {
  if (!geometry) return [];
  if (geometry.type === 'LineString') return [geometry];
  if (geometry.type === 'MultiLineString') {
    return geometry.coordinates.map((coordinates) => ({ type: 'LineString', coordinates }));
  }
  if (geometry.type === 'GeometryCollection') {
    return geometry.geometries.flatMap((g) => asLines(g));
  }
  return [];
}

export function boundsOf(geometries: GeoJSON.Geometry[]): LngLatBounds | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let any = false;
  for (const geometry of geometries) {
    if (!geometry || geometry.type === 'GeometryCollection') continue;
    let box: [number, number, number, number];
    try {
      box = bbox(geometry) as [number, number, number, number];
    } catch {
      continue;
    }
    if (box.some((n) => !Number.isFinite(n))) continue;
    any = true;
    minX = Math.min(minX, box[0]);
    minY = Math.min(minY, box[1]);
    maxX = Math.max(maxX, box[2]);
    maxY = Math.max(maxY, box[3]);
  }
  if (!any || maxX - minX < 1e-8 && maxY - minY < 1e-8) {
    if (!any) return null;
  }
  if (!any) return null;
  return [[minX, minY], [maxX, maxY]];
}

/** A point has no affected polygon. The pad is only so fitBounds has a frame. */
export function pointFrame(lon: number, lat: number, dLon = 3.4, dLat = 2.6): LngLatBounds | null {
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) return null;
  return [[lon - dLon, lat - dLat], [lon + dLon, lat + dLat]];
}

export function firstPoint(geometry: GeoJSON.Geometry | null | undefined): [number, number] | null {
  if (!geometry) return null;
  if (geometry.type === 'Point') {
    const [lon, lat] = geometry.coordinates;
    return Number.isFinite(lon) && Number.isFinite(lat) ? [lon, lat] : null;
  }
  if (geometry.type === 'MultiPoint' && geometry.coordinates[0]) {
    const [lon, lat] = geometry.coordinates[0];
    return Number.isFinite(lon) && Number.isFinite(lat) ? [lon, lat] : null;
  }
  return null;
}

export function bboxOverlap(
  a: [number, number, number, number],
  b: [number, number, number, number],
): boolean {
  return !(a[2] < b[0] || a[0] > b[2] || a[3] < b[1] || a[1] > b[3]);
}

export function lineBBox(line: GeoJSON.LineString): [number, number, number, number] | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of line.coordinates) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  if (!Number.isFinite(minX)) return null;
  return [minX, minY, maxX, maxY];
}
