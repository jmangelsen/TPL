import type { Map } from 'maplibre-gl';

export const RANGE_PHOTO_SOURCE = 'tpl-range-photo';
export const RANGE_PHOTO_LAYER = 'tpl-range-photo';

const TILES = 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}';

type PhotoMap = Map & { __tplPhotoClock?: string; __tplPhotoWait?: boolean; __tplPhotoNight?: number };

function terrainSeated(map: Map): boolean {
  try {
    const center = map.getCenter();
    const elev = map.queryTerrainElevation([center.lng, center.lat]);
    return typeof elev === 'number' && Number.isFinite(elev) && Math.abs(elev) > 50;
  } catch {
    return false;
  }
}

/**
 * USGS imagery under the analysis land. Cities stay on the opaque landuse
 * paint. Mountains and unmapped ground show rock, forest, and snow from the photo.
 */
export function syncRangePhoto(map: Map, night: number): void {
  const host = map as PhotoMap;
  host.__tplPhotoNight = night;
  // USGS tiles share the image queue with the DEM. Asking for them before the
  // center mesh has a height delays the ground the towers and roads seat on.
  if (!map.getSource(RANGE_PHOTO_SOURCE) && !terrainSeated(map)) {
    if (!host.__tplPhotoWait) {
      host.__tplPhotoWait = true;
      const retry = () => {
        if (!terrainSeated(map)) return;
        map.off('data', retry);
        map.off('idle', retry);
        host.__tplPhotoWait = false;
        try { syncRangePhoto(map, host.__tplPhotoNight ?? night); } catch { /* style settling */ }
      };
      map.on('data', retry);
      map.on('idle', retry);
    }
    return;
  }
  if (!map.getSource(RANGE_PHOTO_SOURCE)) {
    try {
      map.addSource(RANGE_PHOTO_SOURCE, {
        type: 'raster',
        tiles: [TILES],
        tileSize: 256,
        maxzoom: 16,
        attribution: 'Imagery: USGS National Map',
      });
    } catch {
      return;
    }
  }
  const fullNight = night >= 0.72;
  // Night is the analysis ground. The photograph stays under the veil as a dark texture, not a daytime picture.
  const opacity = fullNight ? 0.22 : night >= 0.28 ? 0.4 : 0.4;
  const brightness = fullNight ? 0.16 : night >= 0.28 ? 0.55 : 0.78;
  const saturation = fullNight ? -0.85 : -0.04;
  const contrast = fullNight ? 0.02 : 0.06;
  const brightnessMin = 0;
  const clock = `${fullNight ? 'night' : night >= 0.28 ? 'dusk' : 'day'}|${opacity}|${brightness}|${contrast}`;
  if (!map.getLayer(RANGE_PHOTO_LAYER)) {
    const before = map.getLayer('tpl-landcover') ? 'tpl-landcover' : map.getLayer('water') ? 'water' : undefined;
    try {
      map.addLayer({
        id: RANGE_PHOTO_LAYER,
        type: 'raster',
        source: RANGE_PHOTO_SOURCE,
        paint: {
          'raster-opacity': opacity,
          'raster-brightness-max': brightness,
          'raster-brightness-min': brightnessMin,
          'raster-saturation': saturation,
          'raster-contrast': contrast,
        },
      }, before);
    } catch {
      return;
    }
  } else if (host.__tplPhotoClock !== clock) {
    map.setPaintProperty(RANGE_PHOTO_LAYER, 'raster-opacity', opacity);
    map.setPaintProperty(RANGE_PHOTO_LAYER, 'raster-brightness-max', brightness);
    map.setPaintProperty(RANGE_PHOTO_LAYER, 'raster-brightness-min', brightnessMin);
    map.setPaintProperty(RANGE_PHOTO_LAYER, 'raster-saturation', saturation);
    map.setPaintProperty(RANGE_PHOTO_LAYER, 'raster-contrast', contrast);
  }
  host.__tplPhotoClock = clock;
  if (map.getLayer('tpl-landcover') && map.getLayer(RANGE_PHOTO_LAYER)) {
    try { map.moveLayer(RANGE_PHOTO_LAYER, 'tpl-landcover'); } catch { /* style settling */ }
  }
}
