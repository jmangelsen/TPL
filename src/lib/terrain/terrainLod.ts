/**
 * Distant terrain tiles.
 * MapLibre drops several zoom levels toward the horizon. From Longmont that
 * puts the plains and the 3,200 m crest in one tile, so the Front Range reads
 * as a wall behind town. The mesh exaggeration stays on the relief slider.
 * This only asks the horizon for a finer DEM tile. The drape buffer stays the
 * original size, so the basemap does not get blurrier.
 */

import type { Map } from 'maplibre-gl';
import { TERRAIN_MAX_ZOOM } from './dem';

/** How many zooms the horizon climbs above MapLibre's pitched default. */
export const DISTANT_TERRAIN_ZOOM_BOOST = 2;

/** Center tiles stay at the camera zoom. A higher cap would multiply the town. */
export function terrainMeshZoomCap(cameraZoom: number): number {
  if (!Number.isFinite(cameraZoom)) return 0;
  return Math.min(TERRAIN_MAX_ZOOM, Math.max(0, Math.round(cameraZoom)));
}

/** Tile size passed to the horizon cover. Half of this is one extra zoom. */
export function coverTileSize(drapePx: number): number {
  const drape = drapePx > 32 ? drapePx : 512;
  return Math.max(64, drape / 2 ** DISTANT_TERRAIN_ZOOM_BOOST);
}

type LodManager = {
  tileSize: number;
  deltaZoom: number;
  maxzoom: number;
  tileManager?: { tileSize: number | null };
  update: (...args: unknown[]) => boolean;
  __tplLod?: boolean;
};

/**
 * Raise horizon DEM tiles by {@link DISTANT_TERRAIN_ZOOM_BOOST} and sample the
 * DEM at that same zoom. The first `tileSize` read inside an update is the
 * cover; later reads build the drape buffer and keep the original size.
 */
export function sharpenDistantTerrain(map: Map): void {
  const terrain = (map as Map & { terrain?: { tileManager?: LodManager } }).terrain;
  const mgr = terrain?.tileManager;
  if (!mgr || mgr.__tplLod) return;
  const drape = mgr.tileSize;
  if (!(drape > 32)) return;
  mgr.__tplLod = true;
  mgr.deltaZoom = 0;
  const cover = coverTileSize(drape);
  if (mgr.tileManager && mgr.tileManager.tileSize != null) mgr.tileManager.tileSize = cover;
  let arm = false;
  const original = mgr.update.bind(mgr);
  Object.defineProperty(mgr, 'tileSize', {
    configurable: true,
    enumerable: true,
    get() {
      if (arm) {
        arm = false;
        return cover;
      }
      return drape;
    },
    set() {
      /* The drape size is fixed when the terrain is created. */
    },
  });
  mgr.update = function (this: LodManager, ...args: unknown[]) {
    const cam = args[0] as { zoom?: number } | undefined;
    this.maxzoom = terrainMeshZoomCap(typeof cam?.zoom === 'number' ? cam.zoom : map.getZoom());
    arm = true;
    try {
      return original(...args);
    } finally {
      arm = false;
    }
  };
}
