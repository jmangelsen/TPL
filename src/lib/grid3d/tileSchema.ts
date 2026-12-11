/**
 * Vector-tile schema for the static 3D grid archive.
 * The build writes these layers. The client only draws them.
 */

export const GRID3D_TILE_ZOOM = 12;
export const GRID3D_TILE_EXTENT = 4096;
export const GRID3D_TILE_URL = '/tiles/grid3d/grid3d.pmtiles';

export const GRID3D_LAYERS = ['towers', 'spans', 'plants', 'structures', 'turbines', 'solar'] as const;
export type Grid3dLayerName = (typeof GRID3D_LAYERS)[number];
