/**
 * Vector ground for the Analysis view.
 * OpenMapTiles landcover is the generalized natural cover (wood, grass, wetland).
 * Landuse polygons draw on top of it where OSM has them. NLCD's raw classified
 * raster is a bright categorical image that cannot take this palette, so the
 * generalized cover is the landcover layer, which is what shows where landuse
 * is empty. No image plate is involved.
 */

import type { Map as MaplibreMap } from 'maplibre-gl';
import { conflictsWithVoltage } from './cityStyle';
import { xrayOn } from '../map/xray';

const HYPSO_LAYER_ID = 'tpl-hypsometry';

export type GroundClock = 'day' | 'dusk' | 'night';

export function groundClock(night: number): GroundClock {
  if (night >= 0.72) return 'night';
  if (night >= 0.28) return 'dusk';
  return 'day';
}

export type GroundPaint = {
  background: string;
  water: string;
  waterway: string;
  wood: string;
  grass: string;
  wetland: string;
  farm: string;
  park: string;
  residential: string;
  industrial: string;
  road: string;
};

/** Dark terminal colors. Blues stay blue. Nothing here is voltage yellow or orange. */
export const GROUND_PAINT: Record<GroundClock, GroundPaint> = {
  day: {
    background: '#101418',
    water: '#3f7386',
    waterway: '#7094a0',
    wood: '#2c4634',
    grass: '#314232',
    wetland: '#2a4c56',
    farm: '#3c4a32',
    park: '#356048',
    residential: '#2a3644',
    industrial: '#222c36',
    road: '#b7c6d4',
  },
  dusk: {
    background: '#16141a',
    water: '#2a4554',
    waterway: '#4a6e7c',
    wood: '#1c2822',
    grass: '#243028',
    wetland: '#1c3036',
    farm: '#2a261c',
    park: '#243028',
    residential: '#221c22',
    industrial: '#1c1a20',
    road: '#c4b4a4',
  },
  night: {
    background: '#07090c',
    water: '#1a4050',
    waterway: '#245868',
    wood: '#16281c',
    grass: '#18241a',
    wetland: '#143038',
    farm: '#1e2a1c',
    park: '#1a3224',
    residential: '#182028',
    industrial: '#141c24',
    road: '#8a7e72',
  },
};

export function groundPaintConflicts(paint: GroundPaint): string[] {
  const bad: string[] = [];
  for (const [key, hex] of Object.entries(paint)) {
    if (conflictsWithVoltage(hex)) bad.push(key);
  }
  return bad;
}

const LANDCOVER_ID = 'tpl-landcover';
const LANDUSE_ID = 'tpl-landuse';

type Host = MaplibreMap & { __tplGroundClock?: GroundClock };

function paintOf(night: number): GroundPaint {
  return GROUND_PAINT[groundClock(night)];
}

function landcoverColor(paint: GroundPaint): unknown[] {
  return [
    'match', ['get', 'class'],
    'wood', paint.wood,
    'grass', paint.grass,
    'farmland', paint.farm,
    'wetland', paint.wetland,
    'sand', '#2a2824',
    'rock', '#2a2c30',
    paint.grass,
  ];
}

function landuseColor(paint: GroundPaint): unknown[] {
  return [
    'match', ['get', 'class'],
    'residential', paint.residential,
    'industrial', paint.industrial,
    'commercial', paint.industrial,
    'retail', paint.industrial,
    'park', paint.park,
    'forest', paint.wood,
    'farmland', paint.farm,
    'meadow', paint.grass,
    'grass', paint.grass,
    'orchard', paint.farm,
    'vineyard', paint.farm,
    'wetland', paint.wetland,
    'recreation_ground', paint.park,
    'cemetery', paint.park,
    paint.residential,
  ];
}

function beforeWater(map: MaplibreMap): string | undefined {
  if (map.getLayer('water')) return 'water';
  for (const layer of map.getStyle()?.layers ?? []) {
    if (layer.id.startsWith('highway_') || layer.id === 'waterway') return layer.id;
  }
  return undefined;
}

/** Solid landcover and landuse fills. A hatch pattern is what was blurring the woods. */
export function ensureVectorGround(map: MaplibreMap, night = 0): void {
  if (!map.getSource('openmaptiles')) return;
  const paint = paintOf(night);
  const before = beforeWater(map);
  if (map.getLayer('landcover_wood')) {
    try { map.setPaintProperty('landcover_wood', 'fill-pattern', undefined as never); } catch { /* no pattern slot */ }
    try { map.setLayoutProperty('landcover_wood', 'visibility', 'none'); } catch { /* optional */ }
  }
  if (!map.getLayer(LANDCOVER_ID)) {
    map.addLayer({
      id: LANDCOVER_ID,
      type: 'fill',
      source: 'openmaptiles',
      'source-layer': 'landcover',
      paint: {
        'fill-color': landcoverColor(paint) as never,
        'fill-opacity': 0.92,
        'fill-antialias': true,
      },
    }, before);
  } else {
    map.setPaintProperty(LANDCOVER_ID, 'fill-color', landcoverColor(paint) as never);
  }
  if (!map.getLayer(LANDUSE_ID)) {
    map.addLayer({
      id: LANDUSE_ID,
      type: 'fill',
      source: 'openmaptiles',
      'source-layer': 'landuse',
      paint: {
        'fill-color': landuseColor(paint) as never,
        'fill-opacity': 0.88,
        'fill-antialias': true,
      },
    }, before);
  } else {
    map.setPaintProperty(LANDUSE_ID, 'fill-color', landuseColor(paint) as never);
  }
  if (map.getLayer('background')) map.setPaintProperty('background', 'background-color', paint.background);
  if (map.getLayer('water')) {
    map.setPaintProperty('water', 'fill-color', paint.water);
    try { map.setPaintProperty('water', 'fill-antialias', true); } catch { /* optional */ }
  }
  if (map.getLayer('waterway')) map.setPaintProperty('waterway', 'line-color', paint.waterway);
  if (map.getLayer('water-lakes-fill')) {
    map.setPaintProperty('water-lakes-fill', 'fill-color', paint.water);
    map.setPaintProperty('water-lakes-fill', 'fill-opacity', groundClock(night) === 'night' ? 0.8 : 0.72);
  }
  for (const layer of map.getStyle()?.layers ?? []) {
    if (layer.type !== 'line' || !layer.id.startsWith('highway_')) continue;
    if (layer.id.includes('casing') || layer.id.includes('subtle') || layer.id.includes('name')) continue;
    try { map.setPaintProperty(layer.id, 'line-color', paint.road); } catch { /* optional */ }
  }
  if (map.getLayer(HYPSO_LAYER_ID) && !xrayOn()) {
    const fade = groundClock(night) === 'night' ? 0.5 : groundClock(night) === 'dusk' ? 0.72 : 1;
    try { map.setPaintProperty(HYPSO_LAYER_ID, 'color-relief-opacity', fade); } catch { /* optional */ }
  }
  (map as Host).__tplGroundClock = groundClock(night);
}

/**
 * Keep the draped ground within two zoom steps of the camera on a desktop
 * view, and three on a phone, so a pitched horizon does not stair-step into
 * a blurry tile. The drape texture is one step finer on a wide screen.
 */
export function sharpenTerrainDrape(map: MaplibreMap): void {
  const host = map as MaplibreMap & {
    terrain?: { qualityFactor: number; tileManager: { tileSize: number; releaseAllRTT?: () => void } };
    painter?: { renderToTexture?: { rttSize: number } };
    setSourceTileLodParams?: (levels: number, ratio: number, sourceId?: string) => void;
  };
  const terrain = host.terrain;
  const rtt = host.painter?.renderToTexture;
  const mobile = (map.getCanvas()?.clientWidth ?? 1280) < 520;
  if (terrain && rtt) {
    const factor = mobile ? 2 : 3;
    const size = terrain.tileManager.tileSize * factor;
    if (terrain.qualityFactor !== factor || rtt.rttSize !== size) {
      terrain.qualityFactor = factor;
      rtt.rttSize = size;
      try { terrain.tileManager.releaseAllRTT?.(); } catch { /* pool is optional */ }
    }
  }
  const levels = mobile ? 3 : 2;
  const ratio = mobile ? 2 : 3.5;
  try { host.setSourceTileLodParams?.(levels, ratio); } catch { /* style still loading */ }
}
