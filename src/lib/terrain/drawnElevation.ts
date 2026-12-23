import { LngLat, type Map } from 'maplibre-gl';

/**
 * Elevation of the terrain mesh that is actually drawn, exaggeration included.
 * A parent tile standing in for one that has not loaded can be hundreds of
 * meters off. Lines and towers wait for the drawn tile's own DEM.
 * queryTerrainElevation falls back to 0, which would plant a model at sea level,
 * so nothing here calls it.
 */
type TerrainMesh = {
  getDrawnElevationForLngLat?: (lnglat: LngLat, ownDemOnly?: boolean) => number | undefined;
};

type TerrainEvent = { sourceId?: string; sourceDataType?: string };

let revision = 0;
const revisionListeners = new Set<() => void>();

/** Bumps when a DEM tile arrives, so a seat taken while loading is not reused. */
export function terrainRevision(): number {
  return revision;
}

export function subscribeTerrainRevision(listener: () => void): () => void {
  revisionListeners.add(listener);
  return () => revisionListeners.delete(listener);
}

export function bumpTerrainRevision(): number {
  revision += 1;
  seatCache.clear();
  for (const listener of revisionListeners) listener();
  return revision;
}

/**
 * Own DEM of the tile the mesh is drawing. Undefined, or a parent stand-in,
 * is not a height: the caller holds the line until this tile has loaded.
 */
export function elevationFromRenderedTile(ownDem: number | null | undefined): number | null {
  if (ownDem == null || !Number.isFinite(ownDem)) return null;
  return ownDem;
}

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

function readMesh(map: Map, lng: number, lat: number, ownDemOnly: boolean): number | null {
  try {
    const drawn = meshOf(map)?.getDrawnElevationForLngLat?.(new LngLat(lng, lat), ownDemOnly);
    return elevationFromRenderedTile(drawn);
  } catch {
    return null;
  }
}

/** The surface currently drawn, including a parent tile filling in. Buildings sit on this. */
export function sampleDrawnTerrain(map: Map, lng: number, lat: number): number | null {
  return readMesh(map, lng, lat, false);
}

/**
 * The drawn tile's own DEM at the zoom the mesh is rendering.
 * Null while that tile is still a parent stand-in, so a line is held instead
 * of spiked. A different zoom is never substituted.
 */
export function sampleRenderedTile(map: Map, lng: number, lat: number): number | null {
  const exaggeration = map.getTerrain()?.exaggeration ?? 1;
  const zoom = Number.isFinite(map.getZoom()) ? map.getZoom() : 0;
  const key = `own|${revision}|${exaggeration.toFixed(2)}|${zoom.toFixed(1)}|${Math.round(lng * SEAT_CELL)}|${Math.round(lat * SEAT_CELL)}`;
  const cached = seatCache.get(key);
  if (cached !== undefined) return cached;
  const own = readMesh(map, lng, lat, true);
  if (own == null) return null;
  if (seatCache.size > SEAT_CACHE_MAX) seatCache.clear();
  seatCache.set(key, own);
  return own;
}

/**
 * Drawn-mesh elevation for buildings and roads. Only the mesh that is on
 * screen: no z15 fallback and no sea-level query. The key includes the DEM
 * revision, so a finer tile replaces the height that was cached while it loaded.
 */
export function sampleSeatingTerrain(map: Map, lng: number, lat: number): number | null {
  const exaggeration = map.getTerrain()?.exaggeration ?? 1;
  const zoom = Number.isFinite(map.getZoom()) ? map.getZoom() : 0;
  const key = `drawn|${revision}|${exaggeration.toFixed(2)}|${zoom.toFixed(1)}|${Math.round(lng * SEAT_CELL)}|${Math.round(lat * SEAT_CELL)}`;
  const cached = seatCache.get(key);
  if (cached !== undefined) return cached;
  const drawn = sampleDrawnTerrain(map, lng, lat);
  if (drawn == null) return null;
  if (seatCache.size > SEAT_CACHE_MAX) seatCache.clear();
  seatCache.set(key, drawn);
  return drawn;
}

/**
 * The center mesh has a drawn height. Zero is a real coastal elevation.
 * queryTerrainElevation falls back to 0 while the tile is missing, so this
 * reads the drawn mesh and treats a missing sample as unloaded.
 */
export function terrainCenterSeated(map: Map): boolean {
  try {
    if (!map.getTerrain()) return false;
    const center = map.getCenter();
    const drawn = sampleSeatingTerrain(map, center.lng, center.lat);
    return drawn != null && Number.isFinite(drawn);
  } catch {
    return false;
  }
}

/**
 * One trailing bump after a burst of DEM tiles, so lines and the town reseat
 * once the rendered zoom has arrived instead of on every tile.
 */
export function watchTerrainLoads(map: Map): void {
  const host = map as Map & { __tplDemWatch?: boolean };
  if (host.__tplDemWatch) return;
  host.__tplDemWatch = true;
  let timer = 0;
  map.on('sourcedata', (event: TerrainEvent) => {
    const source = map.getTerrain()?.source;
    if (!source || event.sourceId !== source) return;
    if (event.sourceDataType && event.sourceDataType !== 'content') return;
    if (timer) window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      timer = 0;
      bumpTerrainRevision();
    }, 150);
  });
}
