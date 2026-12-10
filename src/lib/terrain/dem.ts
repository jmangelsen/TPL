import type { Map } from 'maplibre-gl';

/** AWS Open Data copy of the Mapzen / Tilezen terrarium tiles. No key. */
export const TERRAIN_SOURCE_ID = 'tpl-terrarium';

export const TERRAIN_TILES =
  'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';

export const TERRAIN_MAX_ZOOM = 15;

/**
 * Compact form of the credit block required by
 * https://github.com/tilezen/joerd/blob/master/docs/attribution.md
 * The map attribution control shows this while hillshade is on.
 */
export const TERRAIN_ATTRIBUTION =
  'Terrain: AWS Open Data (Mapzen Terrarium). ' +
  'US 3DEP, GMTED2010, and SRTM courtesy of the U.S. Geological Survey. ' +
  'ArcticDEM (NSF). Australia © Geoscience Australia. ' +
  'Austria © offene Daten Österreichs. Canada Open Government Licence. ' +
  'EU-DEM / Copernicus. ETOPO1 / NOAA. Mexico INEGI. ' +
  'New Zealand Crown copyright. Norway © Kartverket. UK © Environment Agency.';

export function ensureTerrainSource(map: Map): void {
  if (map.getSource(TERRAIN_SOURCE_ID)) return;
  map.addSource(TERRAIN_SOURCE_ID, {
    type: 'raster-dem',
    tiles: [TERRAIN_TILES],
    encoding: 'terrarium',
    tileSize: 256,
    maxzoom: TERRAIN_MAX_ZOOM,
    attribution: TERRAIN_ATTRIBUTION,
  });
}

/*
Unused. The source above is the whole DEM. A later 3D view can turn it on
without adding another tileset:

export function enableTerrain3D(map: Map): void {
  ensureTerrainSource(map);
  map.setTerrain({ source: TERRAIN_SOURCE_ID, exaggeration: 1.4 });
  map.easeTo({ pitch: 60, duration: 800 });
}

Buildings and data centers would then be fill-extrusion layers, with height
taken from building levels or from data-center capacity scaled to meters.
map.queryTerrainElevation returns a height only after setTerrain is on.
Do not call this from the public map. Hillshade stays a flat raster layer.
*/
