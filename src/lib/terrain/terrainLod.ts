/**
 * Distant terrain tiles.
 * A cover tile smaller than the drape buffer draws the horizon mesh at a
 * higher zoom than the texture draped on it. The step between those zooms is
 * a skirt: the dark band between the plains and the foothills. It also asks
 * for a ring of fine DEM tiles before the town, so buildings wait.
 * The mesh keeps MapLibre's own pitched cover. Mountain color is the
 * hypsometric ramp, not a finer tile.
 */

import type { Map } from 'maplibre-gl';

/** Extra zooms above MapLibre's pitched cover. Zero keeps the cover and the drape on one tile size. */
export const DISTANT_TERRAIN_ZOOM_BOOST = 0;

/** Tile size passed to the horizon cover. It matches the drape so no skirt opens between them. */
export function coverTileSize(drapePx: number): number {
  const drape = drapePx > 32 ? drapePx : 512;
  const boost = DISTANT_TERRAIN_ZOOM_BOOST;
  return Math.max(64, drape / 2 ** boost);
}

/**
 * Leave the terrain tile manager on MapLibre's cover. Near tiles, including
 * the town, stay ahead of the horizon because the horizon is not asked for
 * a second, finer copy.
 */
export function sharpenDistantTerrain(_map: Map): void {
  /* The cover and the drape stay the same size. See DISTANT_TERRAIN_ZOOM_BOOST. */
}
