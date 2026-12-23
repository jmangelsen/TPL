/** Nearest HIFLD transmission feature to a click, including when the flat ribbon is hidden. */

type LineFeature = {
  geometry?: { type?: string; coordinates?: unknown };
  properties?: Record<string, unknown> | null;
};

type SourceMap = {
  querySourceFeatures?: (sourceId: string, params: { sourceLayer: string }) => LineFeature[];
};

function segmentM(lng: number, lat: number, a: number[], b: number[]): number {
  const kx = 111320 * Math.cos((lat * Math.PI) / 180);
  const ky = 110540;
  const ax = (a[0] - lng) * kx;
  const ay = (a[1] - lat) * ky;
  const bx = (b[0] - lng) * kx;
  const by = (b[1] - lat) * ky;
  const dx = bx - ax;
  const dy = by - ay;
  const len = dx * dx + dy * dy;
  const t = len > 0 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len)) : 0;
  return Math.hypot(ax + dx * t, ay + dy * t);
}

function lineDistanceM(geometry: LineFeature['geometry'], lng: number, lat: number): number | null {
  if (!geometry || !Array.isArray(geometry.coordinates)) return null;
  const lines = geometry.type === 'MultiLineString'
    ? geometry.coordinates as number[][][]
    : geometry.type === 'LineString' ? [geometry.coordinates as number[][]] : [];
  let best = Infinity;
  for (const line of lines) {
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1];
      const b = line[i];
      if (!a || !b) continue;
      best = Math.min(best, segmentM(lng, lat, a, b));
    }
  }
  return Number.isFinite(best) ? best : null;
}

export function nearestTransmission(map: SourceMap, lng: number, lat: number, maxM = 220): LineFeature | null {
  if (!map.querySourceFeatures) return null;
  let best: LineFeature | null = null;
  let bestD = maxM;
  try {
    for (const feature of map.querySourceFeatures('tpl-power-tiles', { sourceLayer: 'transmission' })) {
      const distance = lineDistanceM(feature.geometry, lng, lat);
      if (distance == null || distance >= bestD) continue;
      bestD = distance;
      best = feature;
    }
  } catch {
    return null;
  }
  return best;
}
