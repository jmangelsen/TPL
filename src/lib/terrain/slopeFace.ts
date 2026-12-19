import type { Map } from 'maplibre-gl';

export const SLOPE_FACE_SOURCE = 'tpl-slope-face';
export const SLOPE_FACE_LAYER = 'tpl-slope-face';

/**
 * USGS 3DEP rock faces, tiled through this app. Gentle ground is transparent.
 * Wood and wetland are drawn above this layer. The raster waits until the
 * center mesh has a height so it does not hold the DEM queue.
 */
function terrainSeated(map: Map): boolean {
  try {
    const center = map.getCenter();
    const elev = map.queryTerrainElevation([center.lng, center.lat]);
    return typeof elev === 'number' && Number.isFinite(elev) && Math.abs(elev) > 50;
  } catch {
    return false;
  }
}

export function syncSlopeFace(map: Map): void {
  // Relief PNGs share MapLibre's image queue with the DEM. Asking for them
  // before the center mesh has a height keeps the foothills at elevation 0.
  const host = map as Map & { __tplSlopeWait?: boolean };
  if (!map.getSource(SLOPE_FACE_SOURCE) && !terrainSeated(map)) {
    if (!host.__tplSlopeWait) {
      host.__tplSlopeWait = true;
      const retry = () => {
        if (!terrainSeated(map)) return;
        map.off('data', retry);
        map.off('idle', retry);
        host.__tplSlopeWait = false;
        try { syncSlopeFace(map); } catch { /* style settling */ }
      };
      map.on('data', retry);
      map.on('idle', retry);
    }
    return;
  }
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
  const before = map.getLayer('tpl-landcover-cover')
    ? 'tpl-landcover-cover'
    : map.getLayer('tpl-hillshade')
      ? 'tpl-hillshade'
      : map.getLayer('tpl-nwi')
        ? 'tpl-nwi'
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
