import type { Map } from 'maplibre-gl';

export const SLOPE_FACE_SOURCE = 'tpl-slope-face';
export const SLOPE_FACE_LAYER = 'tpl-slope-face';

/**
 * USGS 3DEP rock faces, tiled through this app. Gentle ground is transparent.
 * The layer sits under land cover so forest, wetland, and the night ground stay.
 */
export function syncSlopeFace(map: Map): void {
  const origin = typeof location !== 'undefined' ? location.origin : '';
  if (!map.getSource(SLOPE_FACE_SOURCE)) {
    map.addSource(SLOPE_FACE_SOURCE, {
      type: 'raster',
      tiles: [`${origin}/api/relief/{z}/{x}/{y}.png`],
      tileSize: 256,
      minzoom: 9,
      maxzoom: 14,
      attribution: 'Slope faces: USGS 3DEP',
    });
  }
  const before = map.getLayer('tpl-landcover')
    ? 'tpl-landcover'
    : map.getLayer('tpl-landuse')
      ? 'tpl-landuse'
      : map.getLayer('waterway') ? 'waterway' : map.getLayer('water') ? 'water' : undefined;
  if (!map.getLayer(SLOPE_FACE_LAYER)) {
    map.addLayer({
      id: SLOPE_FACE_LAYER,
      type: 'raster',
      source: SLOPE_FACE_SOURCE,
      minzoom: 9,
      layout: { visibility: 'visible' },
      paint: {
        'raster-opacity': 0.9,
        'raster-fade-duration': 0,
      },
    }, before);
    try { map.triggerRepaint(); } catch { /* style still settling */ }
    return;
  }
  if (before) {
    try { map.moveLayer(SLOPE_FACE_LAYER, before); } catch { /* the face stays where it was added */ }
  }
}
