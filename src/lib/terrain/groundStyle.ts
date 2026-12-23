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
import { syncBuildingVolume } from './buildingVolume';
import { RANGE_PHOTO_LAYER, syncRangePhoto } from './rangePhoto';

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
    wood: '#243f30',
    grass: '#314232',
    wetland: '#1d5558',
    farm: '#3c4a32',
    park: '#356048',
    residential: '#2a3644',
    industrial: '#1a242c',
    road: '#b7c6d4',
  },
  dusk: {
    background: '#16141a',
    water: '#1e4254',
    waterway: '#406878',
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
    water: '#102838',
    waterway: '#2a5464',
    wood: '#0c1014',
    grass: '#0b0f13',
    wetland: '#0c1216',
    farm: '#0c1012',
    park: '#0c1114',
    residential: '#0b0e12',
    industrial: '#0a0d11',
    road: '#5a463c',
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
const COVER_ID = 'tpl-landcover-cover';
const LANDUSE_ID = 'tpl-landuse';

type Host = MaplibreMap & { __tplGroundClock?: GroundClock };

function paintOf(night: number): GroundPaint {
  return GROUND_PAINT[groundClock(night)];
}

function landcoverOpacity(night: number): unknown[] {
  const nightish = night >= 0.55;
  return [
    'match', ['get', 'class'],
    'wood', nightish ? 0.94 : 0.34,
    'grass', nightish ? 0.9 : 0.3,
    'farmland', nightish ? 0.86 : 0.42,
    'wetland', nightish ? 0.94 : 0.62,
    'sand', nightish ? 0.8 : 0.16,
    'rock', nightish ? 0.94 : 0.12,
    nightish ? 0.9 : 0.36,
  ];
}

/** Cities stay opaque. Woods, wetland, and rock stay the analysis colors at night. */
function landuseOpacity(night: number): unknown[] {
  const nightish = night >= 0.55;
  const wild = nightish ? 0.32 : 0.38;
  return [
    'match', ['get', 'class'],
    'residential', 1,
    'industrial', 1,
    'commercial', 1,
    'retail', 1,
    'forest', wild,
    'park', nightish ? 0.64 : 0.42,
    'farmland', nightish ? 0.5 : 0.4,
    'meadow', wild,
    'grass', wild,
    'orchard', wild,
    'vineyard', wild,
    'wetland', nightish ? 0.86 : 0.7,
    'recreation_ground', wild,
    'cemetery', nightish ? 0.2 : 0.4,
    1,
  ];
}

function landcoverColor(paint: GroundPaint): unknown[] {
  return [
    'match', ['get', 'class'],
    'wood', paint.wood,
    'grass', paint.grass,
    'farmland', paint.farm,
    'wetland', paint.wetland,
    'sand', '#3a3832',
    'rock', '#9aa3ac',
    'ice', '#c5ced6',
    'glacier', '#c5ced6',
    'snow', '#c5ced6',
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
        'fill-opacity': landcoverOpacity(night) as never,
        'fill-antialias': true,
      },
    }, before);
  } else {
    map.setPaintProperty(LANDCOVER_ID, 'fill-color', landcoverColor(paint) as never);
  }
  if (!map.getLayer(COVER_ID)) {
    map.addLayer({
      id: COVER_ID,
      type: 'fill',
      source: 'openmaptiles',
      'source-layer': 'landcover',
      filter: ['match', ['get', 'class'], ['wood', 'wetland'], true, false],
      paint: {
        'fill-color': landcoverColor(paint) as never,
        'fill-opacity': landcoverOpacity(night) as never,
        'fill-antialias': true,
      },
    }, before);
  } else {
    map.setPaintProperty(COVER_ID, 'fill-color', landcoverColor(paint) as never);
    map.setPaintProperty(COVER_ID, 'fill-opacity', landcoverOpacity(night) as never);
  }
  if (!map.getLayer(LANDUSE_ID)) {
    map.addLayer({
      id: LANDUSE_ID,
      type: 'fill',
      source: 'openmaptiles',
      'source-layer': 'landuse',
      paint: {
        'fill-color': landuseColor(paint) as never,
        'fill-opacity': landuseOpacity(night) as never,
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
    map.setPaintProperty('water-lakes-fill', 'fill-opacity', groundClock(night) === 'night' ? 0.92 : groundClock(night) === 'dusk' ? 0.84 : 0.78);
  }
  if (map.getLayer('water-lakes-outline')) map.setPaintProperty('water-lakes-outline', 'line-color', paint.waterway);
  if (map.getLayer('water-rivers')) map.setPaintProperty('water-rivers', 'line-color', paint.waterway);
  if (map.getLayer(LANDCOVER_ID)) map.setPaintProperty(LANDCOVER_ID, 'fill-opacity', landcoverOpacity(night) as never);
  if (map.getLayer(LANDUSE_ID)) map.setPaintProperty(LANDUSE_ID, 'fill-opacity', landuseOpacity(night) as never);
  for (const layer of map.getStyle()?.layers ?? []) {
    if (layer.id === LANDCOVER_ID || layer.id === LANDUSE_ID) continue;
    if (layer.type === 'fill' && (layer.id.startsWith('landcover') || layer.id.startsWith('landuse'))) {
      try { map.setLayoutProperty(layer.id, 'visibility', 'none'); } catch { /* optional */ }
    }
  }
  try { syncRangePhoto(map, night); } catch { /* imagery is optional */ }
  for (const layer of map.getStyle()?.layers ?? []) {
    if (layer.type !== 'line' || !layer.id.startsWith('highway_')) continue;
    if (layer.id.includes('name')) continue;
    const casing = layer.id.includes('casing') || layer.id.includes('subtle');
    try {
      map.setPaintProperty(layer.id, 'line-color', casing ? '#4a433c' : paint.road);
      if (!casing) {
        map.setPaintProperty(layer.id, 'line-width', ['interpolate', ['linear'], ['zoom'], 12, 4.6, 14, 5.4, 17, 3.2]);
      }
    } catch { /* optional */ }
  }
  if (map.getLayer(HYPSO_LAYER_ID) && !xrayOn()) {
    // The ramp is clear. Opacity stays 0 so a failed color stop cannot paint a white ridge.
    try { map.setPaintProperty(HYPSO_LAYER_ID, 'color-relief-opacity', 0); } catch { /* optional */ }
  }
  seatGroundStack(map);
  try { syncBuildingVolume(map, night); } catch { /* building source still loading */ }
  (map as Host).__tplGroundClock = groundClock(night);
}

/**
 * Analysis night stays the ground. The USGS photograph is the bottom sheet,
 * under the veil, so it cannot read as a daytime picture. Land color, shade,
 * and the wetland overlay sit above that and below water, roads, and city lights.
 */
export function seatGroundStack(map: MaplibreMap): void {
  let anchor: string | undefined;
  for (const layer of map.getStyle()?.layers ?? []) {
    const id = layer.id;
    if (id === 'water' || id === 'waterway' || id === 'tpl-viirs' || id.startsWith('water-') || id.startsWith('highway_')) {
      anchor = id;
      break;
    }
  }
  if (!anchor) return;
  // Hillshade is above the land color. Opaque landcover was burying the ridges.
  // Rock sits on the ground color. Wood and wetland are painted again above it
  // so a steep face cannot replace forest or a greenway.
  const stack = [RANGE_PHOTO_LAYER, 'tpl-night-veil', LANDCOVER_ID, LANDUSE_ID, 'tpl-slope-face', COVER_ID, 'tpl-hillshade', 'tpl-nwi'];
  for (const id of stack) {
    if (!map.getLayer(id) || id === anchor) continue;
    try { map.moveLayer(id, anchor); } catch { /* style settling */ }
  }
}

/**
 * MapLibre's default pitched tile decay. A cap of two zoom levels makes the
 * pitch curve negative, so the horizon tile jumps several zooms at once.
 * With skirts off, that step is a bright band. Null means leave the decay
 * alone and let fog dim the far mesh instead of dropping it.
 */
export function terrainLodOverride(): { levels: number; ratio: number } | null {
  return null;
}

/**
 * Hypsometry stays on the mesh. A pitched view dims it so a far ridge is
 * quieter. The terrain itself is not culled.
 */
export function reliefOpacity(night: number, pitch: number): number {
  const clock = groundClock(night);
  const base = clock === 'night' ? 0.5 : clock === 'dusk' ? 0.72 : 1;
  const far = Math.min(0.32, Math.max(0, pitch) / 70 * 0.32);
  return base * (1 - far);
}

/**
 * The drape texture is one step finer on a wide screen so land polygons stay
 * sharp. Tile zoom follows MapLibre, which fades toward the horizon without
 * a single LOD step.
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
  const marked = host as typeof host & { __tplLod?: boolean };
  if (!marked.__tplLod) {
    marked.__tplLod = true;
    const lod = terrainLodOverride();
    // Defaults match MapLibre. This also clears a two-level cap left on the map.
    const levels = lod?.levels ?? 9.314;
    const ratio = lod?.ratio ?? 3;
    try { host.setSourceTileLodParams?.(levels, ratio); } catch { /* style still loading */ }
  }
}
