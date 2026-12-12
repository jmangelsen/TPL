import type { Map } from 'maplibre-gl';
import { TX_BAND_DEFS } from '../gridTheme';
import { WATER_LAYER_IDS } from '../waterLayerConfig';
import { clampTerrainExaggeration } from './analysis';
import { ensureTerrainSource, TERRAIN_SOURCE_ID } from './dem';

export const HILLSHADE_LAYER_ID = 'tpl-hillshade';
const STORAGE_KEY = 'tpl.map.hillshade';

/** Bottom-most overlay first, so hillshade is inserted underneath the grid. */
const OVERLAY_ANCHORS = [
  ...WATER_LAYER_IDS,
  'water-rivers-hit',
  'outage-affected-glow',
  'outage-affected-core',
  'outage-reported-glow',
  'outage-reported-core',
  ...[...TX_BAND_DEFS].reverse().flatMap((band) => [`tx-glow-${band.id}`, `tx-${band.id}`]),
  'tx-voltage-labels',
  'substations-glow',
  'substations-fill',
  'substations-hit',
  'data-centers-halo',
  'data-centers-fill',
  'plants-halo',
  'plants-fill',
  'plants-hit',
];

export function readHillshade(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'on';
  } catch {
    return false;
  }
}

export function writeHillshade(on: boolean): void {
  try {
    localStorage.setItem(STORAGE_KEY, on ? 'on' : 'off');
  } catch {
    /* private mode */
  }
}

/**
 * Layer to insert hillshade before. If a satellite raster is already in the
 * style (`tpl-usgs-imagery`), hillshade sits directly above it and still
 * under the grid. Otherwise it sits under the first overlay.
 */
function beforeId(map: Map): string | undefined {
  const layers = map.getStyle()?.layers ?? [];
  for (const layer of layers) {
    if (layer.id === HILLSHADE_LAYER_ID || layer.id === 'tpl-usgs-imagery' || layer.id === 'tpl-night-veil' || layer.id === 'tpl-viirs') continue;
    if (layer.type === 'symbol' && layer.id.startsWith('place_')) return layer.id;
  }
  const imagery = layers.findIndex((layer) => layer.id === 'tpl-usgs-imagery');
  if (imagery >= 0) {
    for (let i = imagery + 1; i < layers.length; i++) {
      if (layers[i].id !== HILLSHADE_LAYER_ID) return layers[i].id;
    }
  }
  for (const id of OVERLAY_ANCHORS) {
    if (map.getLayer(id)) return id;
  }
  return undefined;
}

export function syncHillshade(map: Map, on: boolean, relief = false): void {
  if (!on && !map.getSource(TERRAIN_SOURCE_ID)) return;
  ensureTerrainSource(map);
  const before = beforeId(map);
  const exaggeration = clampTerrainExaggeration(relief ? 0.32 : 0.55);
  if (!map.getLayer(HILLSHADE_LAYER_ID)) {
    map.addLayer(
      {
        id: HILLSHADE_LAYER_ID,
        type: 'hillshade',
        source: TERRAIN_SOURCE_ID,
        layout: { visibility: on ? 'visible' : 'none' },
        paint: {
          'hillshade-method': 'combined',
          'hillshade-exaggeration': exaggeration,
          'hillshade-illumination-direction': 315,
          'hillshade-illumination-altitude': 40,
          'hillshade-shadow-color': '#02040a',
          'hillshade-highlight-color': '#e7eef6',
          'hillshade-accent-color': '#9aa8b8',
        },
      },
      before,
    );
    return;
  }
  map.setLayoutProperty(HILLSHADE_LAYER_ID, 'visibility', on ? 'visible' : 'none');
  map.setPaintProperty(HILLSHADE_LAYER_ID, 'hillshade-exaggeration', exaggeration);
  if (before) map.moveLayer(HILLSHADE_LAYER_ID, before);
}

/** Point the relief hillshade at the same sun the deck lights use. */
export function setHillshadeSun(map: Map, direction: number, altitude: number, night: number): void {
  if (!map.getLayer(HILLSHADE_LAYER_ID)) return;
  map.setPaintProperty(HILLSHADE_LAYER_ID, 'hillshade-illumination-direction', ((direction % 360) + 360) % 360);
  const moon = night > 0.55;
  // A noon sun at 70° flattens relief. Day stays tied to the sun but capped so ridges still read on the dark basemap.
  map.setPaintProperty(HILLSHADE_LAYER_ID, 'hillshade-illumination-altitude', moon ? Math.max(22, Math.min(35, altitude)) : Math.max(18, Math.min(46, altitude)));
  map.setPaintProperty(HILLSHADE_LAYER_ID, 'hillshade-shadow-color', moon ? '#0c1016' : '#05070c');
  map.setPaintProperty(HILLSHADE_LAYER_ID, 'hillshade-highlight-color', moon ? '#3e5568' : '#f3f7fb');
  map.setPaintProperty(HILLSHADE_LAYER_ID, 'hillshade-accent-color', moon ? '#243240' : '#7e93a8');
  map.setPaintProperty(HILLSHADE_LAYER_ID, 'hillshade-exaggeration', clampTerrainExaggeration(moon ? 0.26 : 0.58));
}
