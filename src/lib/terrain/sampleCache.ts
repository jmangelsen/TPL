import type { Map } from 'maplibre-gl';

const samples = new globalThis.Map<string, number | null>();
const MAX = 12_000;

/**
 * True elevation in meters, cached by exaggeration and a ~5 m quantize.
 * `queryTerrainElevation` already includes the mesh exaggeration.
 */
export function cachedTrueElevation(map: Map, lng: number, lat: number): number | null {
  const exaggeration = map.getTerrain()?.exaggeration || 1;
  const qLng = Math.round(lng * 20_000) / 20_000;
  const qLat = Math.round(lat * 20_000) / 20_000;
  const key = `${exaggeration.toFixed(2)}|${qLng}|${qLat}`;
  const hit = samples.get(key);
  if (hit !== undefined) return hit;
  let value: number | null = null;
  try {
    const z = map.queryTerrainElevation([lng, lat]);
    if (z != null && Number.isFinite(z)) value = z / exaggeration;
  } catch {
    value = null;
  }
  if (samples.size > MAX) samples.clear();
  samples.set(key, value);
  return value;
}
