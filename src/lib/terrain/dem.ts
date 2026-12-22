import type { Map } from 'maplibre-gl';
import { gradedTerrainTiles, installGradedDemProtocol, noteTerrainView } from './gradeDem';

/** AWS Open Data copy of the Mapzen / Tilezen terrarium tiles. No key. */
export const TERRAIN_SOURCE_ID = 'tpl-terrarium';
/** Hillshade and hypsometry. Separate from the mesh so the two do not share one DEM texture. */
export const RELIEF_SOURCE_ID = 'tpl-terrarium-relief';

export const TERRAIN_TILES =
  'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';

export const TERRAIN_MAX_ZOOM = 15;

/** DEM tiles stop at z15. A camera at z17 must still query the z15 mesh. */
export function terrainQueryZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return TERRAIN_MAX_ZOOM;
  return Math.min(TERRAIN_MAX_ZOOM, Math.max(0, zoom));
}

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

/**
 * Add the shared Terrarium DEM. Returns false when the stylesheet has not
 * finished parsing yet (`addSource` throws "Style is not done loading").
 *
 * Do not gate this on `map.isStyleLoaded()`. That flag stays false while any
 * source still has a tile in flight, including power-line tiles that never
 * finish, so a gate there leaves the mesh off for the whole session.
 */
export function ensureTerrainSource(map: Map): boolean {
  installGradedDemProtocol();
  noteTerrainView(map);
  try {
    if (map.getSource(TERRAIN_SOURCE_ID)) return true;
  } catch {
    return false;
  }
  try {
    map.addSource(TERRAIN_SOURCE_ID, {
      type: 'raster-dem',
      tiles: [gradedTerrainTiles()],
      encoding: 'terrarium',
      tileSize: 256,
      // Tiles exist from z0. The mesh samples a coarser LOD than the visual zoom
      // (MapLibre builds the skirt from a lower zoom). Relief stays at the slider.
      minzoom: 0,
      maxzoom: TERRAIN_MAX_ZOOM,
      attribution: TERRAIN_ATTRIBUTION,
    });
    return true;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (!/not done loading/i.test(message)) console.warn('[terrain] source skipped', err);
    return false;
  }
}

/**
 * The 3D view calls map.setTerrain({ source: TERRAIN_SOURCE_ID }) on this
 * keyless raster-dem. Hillshade and hypsometry use {@link RELIEF_SOURCE_ID}
 * so they do not share the mesh texture. No API key and no env var.
 */
export function ensureReliefSource(map: Map): boolean {
  installGradedDemProtocol();
  try {
    if (map.getSource(RELIEF_SOURCE_ID)) return true;
  } catch {
    return false;
  }
  try {
    map.addSource(RELIEF_SOURCE_ID, {
      type: 'raster-dem',
      tiles: [gradedTerrainTiles()],
      encoding: 'terrarium',
      tileSize: 256,
      minzoom: 0,
      // The mesh stays at z15. Hillshade stops at z12 so a city street is not
      // stamped into the shade. Ridges remain; curb-height bumps do not.
      maxzoom: 12,
      attribution: TERRAIN_ATTRIBUTION,
    });
    return true;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (!/not done loading/i.test(message)) console.warn('[terrain] relief source skipped', err);
    return false;
  }
}
