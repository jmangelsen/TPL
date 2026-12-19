import type { Map } from 'maplibre-gl';
import { TX_BAND_DEFS } from '../gridTheme';
import { WATER_LAYER_IDS } from '../waterLayerConfig';
import { clampHillshadeExaggeration } from './meshClamp';
import { getVisualFilters } from '../map/visualFilters';
import { ensureReliefSource, RELIEF_SOURCE_ID } from './dem';
import { syncSlopeFace } from './slopeFace';

export const HILLSHADE_LAYER_ID = 'tpl-hillshade';
/**
 * Shading only. The mesh exaggeration stays on the relief slider.
 * Combined hillshade darkens the fall line. The highlight stays nearly
 * transparent so a sunlit forest slope is not painted white.
 */
const RIDGE_SHADE = 0.65;
const SHADE_METHOD = 'standard';
export const RIDGE_HIGHLIGHT = 'rgba(176, 186, 198, 0.04)';
export const RIDGE_SHADOW = 'rgba(14, 18, 26, 0.86)';
export const RIDGE_ACCENT = 'rgba(48, 58, 68, 0.42)';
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
  // Above landcover and landuse. A 0.94 forest fill was burying the shade.
  if (map.getLayer('tpl-nwi')) return 'tpl-nwi';
  if (map.getLayer('waterway')) return 'waterway';
  if (map.getLayer('water')) return 'water';
  const layers = map.getStyle()?.layers ?? [];
  for (const layer of layers) {
    if (layer.id === HILLSHADE_LAYER_ID || layer.id === 'tpl-usgs-imagery' || layer.id === 'tpl-range-photo' || layer.id === 'tpl-night-veil' || layer.id === 'tpl-viirs') continue;
    if (layer.type === 'symbol' && layer.id.startsWith('place_')) return layer.id;
  }
  const imagery = layers.findIndex((layer) => layer.id === 'tpl-usgs-imagery' || layer.id === 'tpl-range-photo');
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

/** Last sun the lighting pass asked for. Night is the view that opens. */
let sunDirection = 315;
let sunAltitude = 32;
let sunNight = 1;
let reliefOn = true;

function shadePaint(): {
  direction: number;
  altitude: number;
  shadow: string;
  highlight: string;
  accent: string;
  exaggeration: number;
} {
  const moon = sunNight > 0.55;
  const base = moon ? 0.36 : reliefOn ? RIDGE_SHADE : 0.42;
  return {
    direction: ((sunDirection % 360) + 360) % 360,
    altitude: moon ? Math.max(28, Math.min(36, sunAltitude)) : Math.max(32, Math.min(48, sunAltitude)),
    shadow: moon ? 'rgba(4, 8, 14, 0.28)' : RIDGE_SHADOW,
    highlight: moon ? 'rgba(186, 194, 204, 0.05)' : RIDGE_HIGHLIGHT,
    accent: moon ? 'rgba(70, 78, 88, 0.12)' : RIDGE_ACCENT,
    exaggeration: clampHillshadeExaggeration(base * getVisualFilters().terrainShade),
  };
}

function applyShade(map: Map, on: boolean): void {
  const paint = shadePaint();
  map.setLayoutProperty(HILLSHADE_LAYER_ID, 'visibility', on ? 'visible' : 'none');
  map.setPaintProperty(HILLSHADE_LAYER_ID, 'hillshade-method', SHADE_METHOD);
  map.setPaintProperty(HILLSHADE_LAYER_ID, 'hillshade-illumination-direction', paint.direction);
  map.setPaintProperty(HILLSHADE_LAYER_ID, 'hillshade-illumination-altitude', paint.altitude);
  map.setPaintProperty(HILLSHADE_LAYER_ID, 'hillshade-shadow-color', paint.shadow);
  map.setPaintProperty(HILLSHADE_LAYER_ID, 'hillshade-highlight-color', paint.highlight);
  map.setPaintProperty(HILLSHADE_LAYER_ID, 'hillshade-accent-color', paint.accent);
  map.setPaintProperty(HILLSHADE_LAYER_ID, 'hillshade-exaggeration', paint.exaggeration);
}

export function syncHillshade(map: Map, on: boolean, relief = false): void {
  if (!on && !map.getSource(RELIEF_SOURCE_ID)) return;
  ensureReliefSource(map);
  reliefOn = relief;
  const before = beforeId(map);
  const paint = shadePaint();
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
          'hillshade-exaggeration': paint.exaggeration,
          'hillshade-illumination-direction': paint.direction,
          'hillshade-illumination-altitude': paint.altitude,
          'hillshade-shadow-color': paint.shadow,
          'hillshade-highlight-color': paint.highlight,
          'hillshade-accent-color': paint.accent,
        },
      },
      before,
    );
    if (on) {
      try { syncSlopeFace(map); } catch { /* the 3DEP face follows the next settle */ }
    }
    return;
  }
  applyShade(map, on);
  if (before) map.moveLayer(HILLSHADE_LAYER_ID, before);
  if (on) {
    try { syncSlopeFace(map); } catch { /* the 3DEP face follows the next settle */ }
  }
}

/** Point the relief hillshade at the same sun the deck lights use. */
export function setHillshadeSun(map: Map, direction: number, altitude: number, night: number): void {
  sunDirection = direction;
  sunAltitude = altitude;
  sunNight = night;
  if (!map.getLayer(HILLSHADE_LAYER_ID)) return;
  applyShade(map, true);
}
