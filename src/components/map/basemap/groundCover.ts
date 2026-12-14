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

/** North-up image of the widened Longmont bbox, ESA WorldCover 10 m. */
const COVER_COORDINATES: [[number, number], [number, number], [number, number], [number, number]] = [
  [-105.2, 40.22],
  [-105.0, 40.22],
  [-105.0, 40.12],
  [-105.2, 40.12],
];

export function syncLongmontGround(
  map: MaplibreMap,
  opts: { rich: boolean; close: boolean; satellite: boolean },
): void {
  if (!map.getStyle()) return;
  if (!map.getSource(COVER_SOURCE)) {
    map.addSource(COVER_SOURCE, {
      type: 'image',
      url: '/data/places/longmont-cover.png',
      coordinates: COVER_COORDINATES,
    });
  }
  if (!map.getSource(CREDIT_SOURCE)) {
    map.addSource(CREDIT_SOURCE, {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: [] },
      attribution: 'Land cover: ESA WorldCover 2021 (CC BY 4.0)',
    });
  }
  const before = firstOverlayId(map);
  if (!map.getLayer(CREDIT_LAYER)) {
    map.addLayer({
      id: CREDIT_LAYER,
      type: 'circle',
      source: CREDIT_SOURCE,
      paint: { 'circle-opacity': 0 },
    });
  }
  if (!map.getLayer(COVER_LAYER)) {
    map.addLayer({
      id: COVER_LAYER,
      type: 'raster',
      source: COVER_SOURCE,
      paint: { 'raster-opacity': 0.32, 'raster-fade-duration': 0 },
    }, before);
  }
  if (!map.getSource(NAIP_SOURCE)) {
    map.addSource(NAIP_SOURCE, {
      type: 'raster',
      tiles: NAIP_TILES,
      tileSize: 256,
      minzoom: 15,
      maxzoom: 18,
      attribution: 'Imagery: USGS National Map, USDA NAIP (public domain)',
    });
  }
  if (!map.getLayer(NAIP_LAYER)) {
    map.addLayer({
      id: NAIP_LAYER,
      type: 'raster',
      source: NAIP_SOURCE,
      minzoom: 15,
      layout: { visibility: 'none' },
      paint: { 'raster-opacity': 0.92, 'raster-fade-duration': 200 },
    }, before);
  }
  const opacity = opts.satellite ? 0.14 : opts.rich ? (opts.close ? 0.2 : 0.68) : 0.32;
  map.setPaintProperty(COVER_LAYER, 'raster-opacity', opacity);
  map.setLayoutProperty(NAIP_LAYER, 'visibility', opts.rich && !opts.satellite ? 'visible' : 'none');
}
