import { LngLat, type Map } from 'maplibre-gl';
import { TERRAIN_MAX_ZOOM, terrainQueryZoom } from './dem';

/**
 * Elevation of the terrain mesh that is actually drawn, exaggeration included.
 * Undefined where that mesh has no DEM yet. queryTerrainElevation falls back to 0,
 * which would plant a model at sea level.
 */
type TerrainMesh = {
  getDrawnElevationForLngLat?: (lnglat: LngLat) => number | undefined;
  getElevationAndDEMStateForLngLat?: (lnglat: LngLat, zoom: number) => { elevation: number; demState: string };
};

function meshOf(map: Map): TerrainMesh | undefined {
  return (map as Map & { terrain?: TerrainMesh }).terrain;
}

/** ~18 m cells. A line sampled every 60 m reuses the cell instead of asking the mesh again. */
const SEAT_CELL = 5000;
const SEAT_CACHE_MAX = 80_000;
const seatCache = new globalThis.Map<string, number>();

export function clearSeatingCache(): void {
  seatCache.clear();
}

export function sampleDrawnTerrain(map: Map, lng: number, lat: number): number | null {
  try {
    const drawn = meshOf(map)?.getDrawnElevationForLngLat?.(new LngLat(lng, lat));
    if (drawn == null || !Number.isFinite(drawn)) return null;
    return drawn;
  } catch {
    return null;
  }
}

/**
 * Drawn-mesh elevation when the tile under the point is on screen, otherwise a
 * loaded DEM fallback. The fallback covers halls that sit just outside the
 * pitched frustum so one off-screen footprint does not hide the campus.
 */
export function sampleSeatingTerrain(map: Map, lng: number, lat: number): number | null {
  const exaggeration = map.getTerrain()?.exaggeration ?? 1;
  const key = `${exaggeration.toFixed(2)}|${Math.round(lng * SEAT_CELL)}|${Math.round(lat * SEAT_CELL)}`;
  const cached = seatCache.get(key);
  if (cached !== undefined) return cached;
  const drawn = sampleUncached(map, lng, lat);
  if (drawn == null) return null;
  if (seatCache.size > SEAT_CACHE_MAX) seatCache.clear();
  seatCache.set(key, drawn);
  return drawn;
}

function elevationAt(map: Map, lng: number, lat: number, zoom: number): number | null {
  try {
    const state = meshOf(map)?.getElevationAndDEMStateForLngLat?.(new LngLat(lng, lat), zoom);
    if (state && state.demState === 'loaded' && Number.isFinite(state.elevation)) return state.elevation;
  } catch {
    return null;
  }
  return null;
}

function sampleUncached(map: Map, lng: number, lat: number): number | null {
  const drawn = sampleDrawnTerrain(map, lng, lat);
  if (drawn != null) return drawn;
  // A pitched camera queries a coarse LOD. Prefer the loaded z15 tile so one
  // sample is not the elevation of a whole coarse tile.
  const fine = elevationAt(map, lng, lat, TERRAIN_MAX_ZOOM);
  if (fine != null) return fine;
  const zoom = terrainQueryZoom(map.getZoom());
  if (zoom < TERRAIN_MAX_ZOOM) {
    const coarse = elevationAt(map, lng, lat, zoom);
    if (coarse != null) return coarse;
  }
  // The public query returns 0 when the DEM is missing. A real coast can be 0,
  // so only trust a non-zero answer here; a loaded DEM of 0 already returned above.
  try {
    const queried = map.queryTerrainElevation([lng, lat]);
    if (queried != null && Number.isFinite(queried) && queried !== 0) return queried;
  } catch {
    return null;
  }
  return null;
}
