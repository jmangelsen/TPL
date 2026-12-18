import type { Map } from 'maplibre-gl';

export const SLOPE_FACE_SOURCE = 'tpl-slope-face';
export const SLOPE_FACE_LAYER = 'tpl-slope-face';

/**
 * USGS 3DEP hillshade, tiled through this app. The Terrarium mesh at a city
 * zoom is too coarse to cut a Front Range face. This raster is the public
 * elevation derivative, darkened so it reads as night relief and not a plaster cast.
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
  const before = map.getLayer('waterway') ? 'waterway' : map.getLayer('water') ? 'water' : undefined;
  if (!map.getLayer(SLOPE_FACE_LAYER)) {
    map.addLayer({
      id: SLOPE_FACE_LAYER,
      type: 'raster',
      source: SLOPE_FACE_SOURCE,
      minzoom: 9,
      layout: { visibility: 'visible' },
      paint: {
        'raster-opacity': 0.86,
        'raster-brightness-min': 0.02,
        'raster-brightness-max': 0.62,
        'raster-contrast': 0.45,
        'raster-saturation': -1,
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
