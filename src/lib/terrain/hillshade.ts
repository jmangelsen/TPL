import type { Map } from 'maplibre-gl';
import { TX_BAND_DEFS } from '../gridTheme';
import { WATER_LAYER_IDS } from '../waterLayerConfig';
import { clampTerrainExaggeration } from './analysis';
import { ensureReliefSource, RELIEF_SOURCE_ID } from './dem';

export const HILLSHADE_LAYER_ID = 'tpl-hillshade';
/**
 * Shading only. The mesh exaggeration stays on the relief slider.
 * Combined hillshade darkens the fall line. The highlight stays nearly
 * transparent so a sunlit forest slope is not painted white.
 */
const RIDGE_SHADE = 0.65;
const SHADE_METHOD = 'combined';
export const RIDGE_HIGHLIGHT = 'rgba(236, 230, 216, 0.16)';
export const RIDGE_SHADOW = 'rgba(22, 28, 36, 0.8)';
export const RIDGE_ACCENT = 'rgba(72, 66, 56, 0.4)';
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
  if (!on && !map.getSource(RELIEF_SOURCE_ID)) return;
  ensureReliefSource(map);
  const before = beforeId(map);
  const exaggeration = clampTerrainExaggeration(relief ? RIDGE_SHADE : 0.42);
  const existing = map.getLayer(HILLSHADE_LAYER_ID) as { source?: string } | undefined;
  if (existing && existing.source !== RELIEF_SOURCE_ID) {
    try { map.removeLayer(HILLSHADE_LAYER_ID); } catch { /* style settling */ }
  }
  if (!map.getLayer(HILLSHADE_LAYER_ID)) {
    map.addLayer(
      {
        id: HILLSHADE_LAYER_ID,
        type: 'hillshade',
        source: RELIEF_SOURCE_ID,
        layout: { visibility: on ? 'visible' : 'none' },
        paint: {
          'hillshade-method': SHADE_METHOD,
          'hillshade-exaggeration': exaggeration,
          'hillshade-illumination-direction': 315,
          'hillshade-illumination-altitude': 50,
          'hillshade-shadow-color': RIDGE_SHADOW,
          'hillshade-highlight-color': RIDGE_HIGHLIGHT,
          'hillshade-accent-color': RIDGE_ACCENT,
        },
      },
      before,
    );
    return;
  }
  map.setLayoutProperty(HILLSHADE_LAYER_ID, 'visibility', on ? 'visible' : 'none');
  map.setPaintProperty(HILLSHADE_LAYER_ID, 'hillshade-method', SHADE_METHOD);
  map.setPaintProperty(HILLSHADE_LAYER_ID, 'hillshade-exaggeration', exaggeration);
  map.setPaintProperty(HILLSHADE_LAYER_ID, 'hillshade-shadow-color', RIDGE_SHADOW);
  map.setPaintProperty(HILLSHADE_LAYER_ID, 'hillshade-highlight-color', RIDGE_HIGHLIGHT);
  map.setPaintProperty(HILLSHADE_LAYER_ID, 'hillshade-accent-color', RIDGE_ACCENT);
  if (before) map.moveLayer(HILLSHADE_LAYER_ID, before);
}

/** Point the relief hillshade at the same sun the deck lights use. */
export function setHillshadeSun(map: Map, direction: number, altitude: number, night: number): void {
  if (!map.getLayer(HILLSHADE_LAYER_ID)) return;
  map.setPaintProperty(HILLSHADE_LAYER_ID, 'hillshade-illumination-direction', ((direction % 360) + 360) % 360);
  const moon = night > 0.55;
  map.setPaintProperty(HILLSHADE_LAYER_ID, 'hillshade-method', SHADE_METHOD);
  map.setPaintProperty(HILLSHADE_LAYER_ID, 'hillshade-illumination-altitude', moon ? Math.max(28, Math.min(40, altitude)) : Math.max(32, Math.min(48, altitude)));
  map.setPaintProperty(HILLSHADE_LAYER_ID, 'hillshade-shadow-color', moon ? 'rgba(16, 22, 32, 0.72)' : RIDGE_SHADOW);
  map.setPaintProperty(HILLSHADE_LAYER_ID, 'hillshade-highlight-color', moon ? 'rgba(120, 132, 144, 0.1)' : RIDGE_HIGHLIGHT);
  map.setPaintProperty(HILLSHADE_LAYER_ID, 'hillshade-accent-color', moon ? 'rgba(36, 48, 60, 0.36)' : RIDGE_ACCENT);
  map.setPaintProperty(HILLSHADE_LAYER_ID, 'hillshade-exaggeration', clampTerrainExaggeration(moon ? 0.4 : RIDGE_SHADE));
}
