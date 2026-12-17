import type { Map as MaplibreMap } from 'maplibre-gl';
import { firstOverlayId } from './order';

const COVER_SOURCE = 'tpl-worldcover';
const COVER_LAYER = 'tpl-worldcover';
const CREDIT_SOURCE = 'tpl-worldcover-credit';
const CREDIT_LAYER = 'tpl-worldcover-credit';
const NAIP_SOURCE = 'tpl-naip-close';
const NAIP_LAYER = 'tpl-naip-close';

/** Same public-domain tiles as the satellite basemap. No key. */
const NAIP_TILES = [
  'https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}',
];

/**
 * The old land-cover plate was one image quad over the Longmont box
 * (-105.2..-105.0, 40.12..40.22). MapLibre draws an image source as two
 * triangles at a constant altitude, so the plate floated above the mesh,
 * ignored Day and Night, and the second triangle stuck out as a grey wedge.
 * It is never drawn. Close aerial photos are raster tiles, which drape.
 */
export function groundPlateOpacity(_night = 0): number {
  return 0;
}

function dropPlate(map: MaplibreMap): void {
  if (map.getLayer(COVER_LAYER)) map.removeLayer(COVER_LAYER);
  if (map.getLayer(CREDIT_LAYER)) map.removeLayer(CREDIT_LAYER);
  if (map.getSource(COVER_SOURCE)) map.removeSource(COVER_SOURCE);
  if (map.getSource(CREDIT_SOURCE)) map.removeSource(CREDIT_SOURCE);
}

export function syncLongmontGround(
  map: MaplibreMap,
  opts: { rich: boolean; close: boolean; satellite: boolean; night?: number },
): void {
  if (!map.getStyle()) return;
  dropPlate(map);
  const before = firstOverlayId(map);
  if (!map.getSource(NAIP_SOURCE)) {
    map.addSource(NAIP_SOURCE, {
      type: 'raster',
      tiles: NAIP_TILES,
      tileSize: 256,
      minzoom: 12,
      maxzoom: 18,
      attribution: 'Imagery: USGS National Map, USDA NAIP (public domain). Land cover: ESA WorldCover 2021 (CC BY 4.0)',
    });
  }
  if (!map.getLayer(NAIP_LAYER)) {
    map.addLayer({
      id: NAIP_LAYER,
      type: 'raster',
      source: NAIP_SOURCE,
      minzoom: 12,
      layout: { visibility: 'none' },
      paint: {
        'raster-opacity': 0.92,
        'raster-fade-duration': 200,
        'raster-resampling': 'linear',
      },
    }, before);
  }
  const night = opts.night ?? 0;
  // Realistic drapes the public USGS / NAIP imagery. Analysis stays on the vector ground.
  // Night pulls the photo down so it follows the clock instead of staying a day plate.
  const showAerial = opts.rich && !opts.satellite;
  map.setLayoutProperty(NAIP_LAYER, 'visibility', showAerial ? 'visible' : 'none');
  if (!showAerial) return;
  const dusk = night >= 0.28 && night < 0.72;
  map.setPaintProperty(NAIP_LAYER, 'raster-opacity', night >= 0.72 ? 0.34 : dusk ? 0.62 : 0.9);
  map.setPaintProperty(NAIP_LAYER, 'raster-saturation', night >= 0.28 ? -0.55 : 0);
  map.setPaintProperty(NAIP_LAYER, 'raster-brightness-max', night >= 0.72 ? 0.28 : dusk ? 0.62 : 1);
  map.setPaintProperty(NAIP_LAYER, 'raster-brightness-min', 0);
}
