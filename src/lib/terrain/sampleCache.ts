import type { Map } from 'maplibre-gl';
import { sampleDrawnTerrain } from './drawnElevation';

const samples = new globalThis.Map<string, number>();
const MAX = 12_000;

/**
 * True elevation in meters, cached by exaggeration and a ~5 m quantize.
 * The drawn mesh is the sample. `queryTerrainElevation` returns 0 before a
 * tile exists, and caching that 0 made Longmont read as sea level with a
 * 0% slope. A miss is not cached, so the readout can update once the tile lands.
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
    const drawn = sampleDrawnTerrain(map, lng, lat);
    if (drawn != null && Number.isFinite(drawn)) value = drawn / exaggeration;
    else {
      const z = map.queryTerrainElevation([lng, lat]);
      // 0 is the unloaded-tile sentinel. A drawn mesh of 0 m is accepted above.
      if (z != null && Number.isFinite(z) && Math.abs(z) > 1) value = z / exaggeration;
    }
  } catch {
    value = null;
  }
  if (value == null) return null;
  if (samples.size > MAX) samples.clear();
  samples.set(key, value);
  return value;
}
