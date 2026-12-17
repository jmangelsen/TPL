import type { Map as MaplibreMap } from 'maplibre-gl';
import { ensureVectorGround, groundClock } from '../../../lib/terrain/groundStyle';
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

/**
 * Realistic night keeps the photo as a dim hint. A white NAIP road at full
 * brightness is the wide band. The vector asphalt, same colors as Analysis,
 * is what reads as the road.
 */
export function aerialDrapePaint(night: number): { opacity: number; brightnessMax: number; saturation: number; contrast: number } {
  const clock = groundClock(night);
  if (clock === 'night') return { opacity: 0.22, brightnessMax: 0.14, saturation: -0.85, contrast: -0.35 };
  if (clock === 'dusk') return { opacity: 0.55, brightnessMax: 0.48, saturation: -0.4, contrast: -0.1 };
  return { opacity: 0.9, brightnessMax: 1, saturation: 0, contrast: 0 };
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
  // Night pulls the photo down so a concrete road cannot outshine the asphalt ribbons.
  const showAerial = opts.rich && !opts.satellite;
  map.setLayoutProperty(NAIP_LAYER, 'visibility', showAerial ? 'visible' : 'none');
  try { ensureVectorGround(map, night); } catch { /* vector source still loading */ }
  if (!showAerial) return;
  const paint = aerialDrapePaint(night);
  map.setPaintProperty(NAIP_LAYER, 'raster-opacity', paint.opacity);
  map.setPaintProperty(NAIP_LAYER, 'raster-saturation', paint.saturation);
  map.setPaintProperty(NAIP_LAYER, 'raster-contrast', paint.contrast);
  map.setPaintProperty(NAIP_LAYER, 'raster-brightness-max', paint.brightnessMax);
  map.setPaintProperty(NAIP_LAYER, 'raster-brightness-min', 0);
  const firstRoad = (map.getStyle()?.layers ?? []).find((layer) =>
    layer.type === 'line' && layer.id.startsWith('highway_') && !layer.id.includes('name'),
  );
  if (firstRoad) {
    try { map.moveLayer(NAIP_LAYER, firstRoad.id); } catch { /* style settling */ }
  }
}
