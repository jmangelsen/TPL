import type { ImageSource, Map } from 'maplibre-gl';
import { GRID_BASEMAP, TX_BAND_DEFS } from '../gridTheme';
import {
  emissiveLineColor,
  mixHex,
  nightVeilOpacity,
  viirsLayerOpacity,
} from './blackMarble';
import { installBlackMarbleProtocol } from './blackMarbleProtocol';
import { syncNightPoints } from './nightPointLayer';
import { nightFactor, type SunPose } from './sun';

const VIIRS_SOURCE = 'tpl-viirs';
const VIIRS_LAYER = 'tpl-viirs';
const HORIZON_SOURCE = 'tpl-viirs-horizon';
const HORIZON_LAYER = 'tpl-viirs-horizon';
const VEIL_SOURCE = 'tpl-night-veil';
const VEIL_LAYER = 'tpl-night-veil';
const WINDOW_IMAGE = 'tpl-windows';
const BUILDING_LAYER = 'tpl-buildings-3d';
const IMAGERY_LAYER = 'tpl-usgs-imagery';
const HILLSHADE_LAYER = 'tpl-hillshade';

/**
 * Tone-mapped Black Marble. The protocol upsamples and recolors each tile.
 * Level 8 is the native zoom; MapLibre overzooms it with linear resampling.
 */
export const VIIRS_TILES = ['tplmarble://blackmarble/{z}/{y}/{x}'];

const WORLD_VEIL = {
  type: 'Feature' as const,
  properties: {},
  geometry: {
    type: 'Polygon' as const,
    coordinates: [[[-180, -85], [180, -85], [180, 85], [-180, 85], [-180, -85]]],
  },
};

/** First place label, so the drape sits under names, grid lines, plants, and substations. */
function drapeAnchor(map: Map): string | undefined {
  const layers = map.getStyle()?.layers ?? [];
  for (const layer of layers) {
    if (layer.id === VEIL_LAYER || layer.id === VIIRS_LAYER || layer.id === IMAGERY_LAYER || layer.id === HILLSHADE_LAYER) continue;
    if (layer.type === 'symbol' && layer.id.startsWith('place_')) return layer.id;
  }
  for (const layer of layers) {
    if (layer.id.startsWith('tx-') || layer.id.startsWith('plants-') || layer.id.startsWith('substations-')) return layer.id;
  }
  return undefined;
}

/**
 * Imagery, a dark veil, hillshade, then city lights, all immediately under the anchor.
 * Later moveLayer calls sit closer to the labels, so the lights stay on top of the veil.
 */
function stackDrape(map: Map): void {
  const anchor = drapeAnchor(map);
  if (!anchor) return;
  for (const id of [IMAGERY_LAYER, VEIL_LAYER, HILLSHADE_LAYER, VIIRS_LAYER, HORIZON_LAYER]) {
    if (!map.getLayer(id) || id === anchor) continue;
    try { map.moveLayer(id, anchor); } catch { /* layer was removed mid-update */ }
  }
}

function ensureWindows(map: Map): void {
  if (map.hasImage(WINDOW_IMAGE)) return;
  const width = 64;
  const height = 32;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.fillStyle = '#100e0c';
  ctx.fillRect(0, 0, width, height);
  const lights = ['#ffd7a1', '#ffb15a', '#fff1d2', '#1a1612', '#e89a55', '#ffe6bf'];
  for (let col = 0; col < 4; col++) {
    ctx.fillStyle = lights[col % lights.length];
    ctx.fillRect(6 + col * 15, 7, 8, 16);
  }
  const image = ctx.getImageData(0, 0, width, height);
  map.addImage(WINDOW_IMAGE, image, { pixelRatio: 2 });
}

function ensureVeil(map: Map): void {
  if (!map.getSource(VEIL_SOURCE)) map.addSource(VEIL_SOURCE, { type: 'geojson', data: WORLD_VEIL });
  if (map.getLayer(VEIL_LAYER)) return;
  map.addLayer({
    id: VEIL_LAYER,
    type: 'fill',
    source: VEIL_SOURCE,
    paint: {
      'fill-color': '#02060f',
      'fill-opacity': 0,
      'fill-opacity-transition': { duration: 500, delay: 0 },
    },
  }, drapeAnchor(map));
}

function ensureViirs(map: Map): void {
  installBlackMarbleProtocol();
  if (!map.getSource(VIIRS_SOURCE)) {
    map.addSource(VIIRS_SOURCE, {
      type: 'raster',
      tiles: VIIRS_TILES,
      tileSize: 512,
      maxzoom: 8,
      attribution: 'Night lights: NASA Black Marble (VIIRS), public domain',
    });
  }
  if (!map.getLayer(VIIRS_LAYER)) {
    map.addLayer({
      id: VIIRS_LAYER,
      type: 'raster',
      source: VIIRS_SOURCE,
      paint: {
        'raster-opacity': 0,
        'raster-fade-duration': 400,
        'raster-resampling': 'linear',
        'raster-layer-blend': 'plus-lighter',
        'raster-contrast': 0,
        'raster-saturation': 0,
        'raster-brightness-min': 0,
        'raster-brightness-max': 1,
      },
    }, drapeAnchor(map));
  }
}

const HORIZON_FALLBACK: [[number, number], [number, number], [number, number], [number, number]] = [
  [-105.2, 39.9],
  [-104.7, 39.9],
  [-104.7, 39.5],
  [-105.2, 39.5],
];

function ensureHorizon(map: Map): void {
  if (!map.getSource(HORIZON_SOURCE)) {
    map.addSource(HORIZON_SOURCE, {
      type: 'image',
      coordinates: HORIZON_FALLBACK,
    });
  }
  if (map.getLayer(HORIZON_LAYER)) return;
  map.addLayer({
    id: HORIZON_LAYER,
    type: 'raster',
    source: HORIZON_SOURCE,
    paint: {
      'raster-opacity': 0,
      'raster-fade-duration': 0,
      'raster-resampling': 'linear',
      'raster-layer-blend': 'plus-lighter',
    },
  }, drapeAnchor(map));
}

/** Distance-masked Black Marble for the ground past the street lamps. Hidden at regional zooms. */
export function syncHorizonMarble(
  map: Map,
  coordinates: [[number, number], [number, number], [number, number], [number, number]] | null,
  image?: ImageBitmap,
): void {
  try {
    ensureHorizon(map);
    stackDrape(map);
  } catch {
    return;
  }
  if (!map.getLayer(HORIZON_LAYER)) return;
  if (!coordinates || !image) {
    try { map.setPaintProperty(HORIZON_LAYER, 'raster-opacity', 0); } catch { /* layer gone */ }
    return;
  }
  const source = map.getSource(HORIZON_SOURCE) as ImageSource | undefined;
  try {
    source?.updateImage({ image, coordinates });
    map.setPaintProperty(HORIZON_LAYER, 'raster-opacity', 1);
    map.setPaintProperty(HORIZON_LAYER, 'raster-layer-blend', 'plus-lighter');
  } catch {
    /* image source is optional */
  }
}

function satelliteOn(map: Map): boolean {
  if (!map.getLayer(IMAGERY_LAYER)) return false;
  try {
    return map.getLayoutProperty(IMAGERY_LAYER, 'visibility') !== 'none';
  } catch {
    return false;
  }
}

/** Dim land and imagery, and lift line and label paint so they stay readable on the glow. */
function applyNightReadability(map: Map, night: number): void {
  const depth = Math.max(0, Math.min(1, night));
  const satellite = satelliteOn(map);
  for (const band of TX_BAND_DEFS) {
    const core = `tx-${band.id}`;
    const glow = `tx-glow-${band.id}`;
    if (map.getLayer(core)) {
      try { map.setPaintProperty(core, 'line-color', depth > 0.04 ? emissiveLineColor(band.color, depth) : band.color); }
      catch { /* layer has no line color */ }
    }
    if (map.getLayer(glow)) {
      const day = satellite ? '#061018' : band.color;
      const lit = mixHex(band.color, '#fff6e8', 0.45);
      try { map.setPaintProperty(glow, 'line-color', depth > 0.04 ? mixHex(day, lit, depth) : day); }
      catch { /* optional */ }
    }
  }
  const label = depth > 0.2 ? mixHex(GRID_BASEMAP.label, '#e8eef6', depth) : GRID_BASEMAP.label;
  for (const layer of map.getStyle()?.layers ?? []) {
    if (layer.type !== 'symbol' || !layer.id.startsWith('place_')) continue;
    try {
      map.setPaintProperty(layer.id, 'text-color', label);
      map.setPaintProperty(layer.id, 'text-halo-color', '#000000');
      map.setPaintProperty(layer.id, 'text-halo-width', depth > 0.2 ? 1.45 : 1);
    } catch { /* icon-only symbol */ }
  }
  if (map.getLayer('plants-labels')) {
    try {
      map.setPaintProperty('plants-labels', 'text-color', depth > 0.2 ? '#f7fbff' : '#E8EEF4');
      map.setPaintProperty('plants-labels', 'text-halo-color', '#000000');
      map.setPaintProperty('plants-labels', 'text-halo-width', depth > 0.2 ? 1.7 : 1.25);
    } catch { /* optional */ }
  }
  if (map.getLayer('tx-voltage-labels')) {
    try {
      map.setPaintProperty('tx-voltage-labels', 'text-halo-color', '#000000');
      map.setPaintProperty('tx-voltage-labels', 'text-halo-width', depth > 0.2 ? 1.9 : 1.5);
    } catch { /* optional */ }
  }
  if (map.getLayer(IMAGERY_LAYER)) {
    try {
      map.setPaintProperty(IMAGERY_LAYER, 'raster-brightness-max', 1 - depth * 0.88);
      map.setPaintProperty(IMAGERY_LAYER, 'raster-saturation', depth > 0.45 ? -0.45 : 0);
    } catch { /* imagery is optional */ }
  }
}

function syncWindows(map: Map, night: number, zoom: number): void {
  if (!map.getLayer(BUILDING_LAYER)) return;
  const lit = night > 0.4 && zoom >= 15;
  try {
    if (lit) {
      ensureWindows(map);
      map.setPaintProperty(BUILDING_LAYER, 'fill-extrusion-pattern', WINDOW_IMAGE);
      map.setPaintProperty(BUILDING_LAYER, 'fill-extrusion-vertical-gradient', false);
      map.setPaintProperty(BUILDING_LAYER, 'fill-extrusion-color', [
        'match',
        ['%', ['coalesce', ['to-number', ['get', 'osm_id']], ['to-number', ['id']], 1], 4],
        0, '#1c1814',
        1, '#241c16',
        2, '#16141a',
        '#201a16',
      ]);
      map.setPaintProperty(BUILDING_LAYER, 'fill-extrusion-opacity', 0.94);
    } else {
      map.setPaintProperty(BUILDING_LAYER, 'fill-extrusion-pattern', '');
      map.setPaintProperty(BUILDING_LAYER, 'fill-extrusion-vertical-gradient', true);
      map.setPaintProperty(BUILDING_LAYER, 'fill-extrusion-color', '#3a4656');
      map.setPaintProperty(BUILDING_LAYER, 'fill-extrusion-opacity', 0.72);
    }
  } catch {
    /* pattern paint is optional */
  }
}

/** Regional Black Marble under the labels, and point lights from zoom 10. */
export function syncNightLayers(map: Map, pose: SunPose, cityLights: boolean): void {
  const night = nightFactor(pose.altitudeDeg);
  const zoom = map.getZoom();
  ensureVeil(map);
  ensureViirs(map);
  ensureHorizon(map);
  stackDrape(map);
  if (map.getLayer(VEIL_LAYER)) map.setPaintProperty(VEIL_LAYER, 'fill-opacity', nightVeilOpacity(night));
  if (map.getLayer(VIIRS_LAYER)) {
    map.setPaintProperty(VIIRS_LAYER, 'raster-opacity', viirsLayerOpacity(zoom, night, cityLights));
    map.setPaintProperty(VIIRS_LAYER, 'raster-layer-blend', 'plus-lighter');
    map.setPaintProperty(VIIRS_LAYER, 'raster-resampling', 'linear');
    map.setPaintProperty(VIIRS_LAYER, 'raster-contrast', 0);
    map.setPaintProperty(VIIRS_LAYER, 'raster-saturation', 0);
    map.setPaintProperty(VIIRS_LAYER, 'raster-brightness-min', 0);
    map.setPaintProperty(VIIRS_LAYER, 'raster-brightness-max', 1);
  }
  syncNightPoints(map, night, cityLights);
  applyNightReadability(map, night);
  syncWindows(map, cityLights ? night : 0, zoom);
}

export function clearNightLayers(map: Map): void {
  syncWindows(map, 0, 0);
  applyNightReadability(map, 0);
  syncNightPoints(map, 0, false);
  syncHorizonMarble(map, null);
  for (const id of [VIIRS_LAYER, VEIL_LAYER]) {
    if (!map.getLayer(id)) continue;
    try { map.setPaintProperty(id, id === VIIRS_LAYER ? 'raster-opacity' : 'fill-opacity', 0); } catch { /* layer gone */ }
  }
}
