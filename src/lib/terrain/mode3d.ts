import type { ExpressionSpecification, Map } from 'maplibre-gl';
import { TX_BAND_DEFS } from '../gridTheme';
import { ensureTerrainSource, TERRAIN_SOURCE_ID } from './dem';
import { syncHillshade } from './hillshade';

/** Keyless Terrarium DEM. Same source as hillshade. No env var. */
export const DEFAULT_EXAGGERATION = 1.5;
export const MIN_EXAGGERATION = 1;
export const MAX_EXAGGERATION = 5;
/** @deprecated Use DEFAULT_EXAGGERATION. Kept so older imports still compile. */
export const TERRAIN_EXAGGERATION = DEFAULT_EXAGGERATION;
export const VIEW3D_PITCH = 58;
export const VIEW3D_MAX_PITCH = 85;

/**
 * Leftover screen-space lift, in pixels, from the earlier tilted view.
 * 3D now drapes every line on the terrain mesh, so the map calls this with the lift off.
 */
export const BAND_LIFT_PX: Record<string, number> = {
  '735plus': 28,
  '500-734': 20,
  '345-499': 14,
  '230-344': 8,
  '100-229': 4,
  '69-99': 0,
};

const SKY_ON = {
  'sky-color': '#061018',
  'horizon-color': '#24344a',
  'fog-color': '#121a24',
  'sky-horizon-blend': 0.72,
  'horizon-fog-blend': 0.58,
  'fog-ground-blend': 0.28,
  'atmosphere-blend': 0.65,
};

const SKY_OFF = {
  'atmosphere-blend': 0,
  'fog-ground-blend': 0,
  'horizon-fog-blend': 0,
  'sky-horizon-blend': 0,
};

const HIGHLIGHT_IDS = [
  'tx-highlighted',
  'tx-highlighted-glow',
  'route-tx-largest',
  'route-tx-largest-glow',
  'route-tx-start',
  'route-tx-start-glow',
];

export function liftPxForVoltage(kv: number): number {
  if (kv >= 735) return BAND_LIFT_PX['735plus'];
  if (kv >= 500) return BAND_LIFT_PX['500-734'];
  if (kv >= 345) return BAND_LIFT_PX['345-499'];
  if (kv >= 230) return BAND_LIFT_PX['230-344'];
  if (kv >= 100) return BAND_LIFT_PX['100-229'];
  return 0;
}

function liftExpr(px: number): ExpressionSpecification {
  const stop = (scale: number): ExpressionSpecification => ['literal', [0, -Math.round(px * scale)]];
  return ['interpolate', ['linear'], ['zoom'], 3, stop(0.7), 6, stop(1), 9, stop(1.15), 12, stop(1.3)];
}

function setLineLift(map: Map, id: string, px: number): void {
  if (!map.getLayer(id)) return;
  try {
    map.setPaintProperty(id, 'line-translate-anchor', 'viewport');
    map.setPaintProperty(id, 'line-translate', px > 0 ? liftExpr(px) : [0, 0]);
  } catch (err) {
    console.warn('[3d] line lift skipped', id, err);
  }
}

/** Clear any leftover screen-space lift so transmission drapes on the terrain. Safe to call often. */
export function syncVoltageLift(map: Map, on: boolean, highlightPx = 14): void {
  for (const band of TX_BAND_DEFS) {
    const px = on ? (BAND_LIFT_PX[band.id] ?? 0) : 0;
    setLineLift(map, `tx-${band.id}`, px);
    setLineLift(map, `tx-glow-${band.id}`, px);
  }
  const hi = on ? highlightPx : 0;
  for (const id of HIGHLIGHT_IDS) setLineLift(map, id, hi);
  if (map.getLayer('tx-voltage-labels')) {
    try {
      map.setPaintProperty('tx-voltage-labels', 'text-translate-anchor', 'viewport');
      map.setPaintProperty('tx-voltage-labels', 'text-translate', on ? [0, -Math.round(highlightPx * 0.6)] : [0, 0]);
    } catch {
      /* symbol paint differs across styles */
    }
  }
}

/** Ground-truth context lines are one layer, so color carries voltage and the whole set lifts together. */
export function syncContextLines(map: Map, on: boolean): void {
  const core = 'context-transmission-layer';
  const glow = 'context-transmission-glow';
  if (map.getLayer(core)) {
    map.setPaintProperty(
      core,
      'line-color',
      on
        ? ([
            'step',
            ['coalesce', ['to-number', ['get', 'VOLTAGE']], 0],
            '#6B4FA8',
            100, '#4B55B8',
            230, '#5B63C9',
            345, '#22C7C9',
            500, '#3DE8D0',
            735, '#F4F7FA',
          ] as ExpressionSpecification)
        : '#C4CBD3',
    );
  }
  if (map.getLayer(glow)) {
    map.setPaintProperty(glow, 'line-color', on ? '#9AA4B2' : '#6B7480');
  }
  // Lines drape on the terrain mesh. Voltage is carried by color, not a screen-space lift.
  setLineLift(map, core, 0);
  setLineLift(map, glow, 0);
}

function lockFlat(map: Map): void {
  map.setMaxPitch(0);
  map.dragRotate.disable();
  map.touchZoomRotate.disableRotation();
  map.touchPitch.disable();
  map.keyboard.disableRotation();
}

const BUILDING_LAYER = 'tpl-buildings-3d';

/**
 * Left-drag pans. Right-drag and ctrl-drag orbit the terrain under the pointer.
 * Scroll zooms toward the cursor. Pinch rotates. Arrow keys pan.
 */
export function enableTerrainNavigation(map: Map): void {
  map.setMaxPitch(VIEW3D_MAX_PITCH);
  map.dragPan.enable();
  map.scrollZoom.enable();
  map.dragRotate.enable({ around: 'pointer' });
  map.touchZoomRotate.enable();
  map.touchZoomRotate.enableRotation();
  map.touchPitch.enable();
  map.keyboard.enable();
  map.keyboard.enableRotation();
  map.doubleClickZoom.enable();
  map.boxZoom.enable();
}

/** OpenMapTiles buildings, extruded where the tiles carry a height. City zoom only. */
export function syncBuildings(map: Map, on: boolean): void {
  if (!on) {
    if (map.getLayer(BUILDING_LAYER)) map.removeLayer(BUILDING_LAYER);
    if (map.getLayer('building')) {
      try { map.setLayoutProperty('building', 'visibility', 'visible'); } catch { /* style has no layout */ }
    }
    return;
  }
  if (!map.getSource('openmaptiles') || map.getLayer(BUILDING_LAYER)) {
    if (map.getLayer('building') && map.getLayer(BUILDING_LAYER)) {
      try { map.setLayoutProperty('building', 'visibility', 'none'); } catch { /* already hidden */ }
    }
    return;
  }
  try {
    map.addLayer({
      id: BUILDING_LAYER,
      type: 'fill-extrusion',
      source: 'openmaptiles',
      'source-layer': 'building',
      minzoom: 13,
      paint: {
        'fill-extrusion-color': '#3a4656',
        'fill-extrusion-height': ['coalesce', ['to-number', ['get', 'render_height']], 6],
        'fill-extrusion-base': ['coalesce', ['to-number', ['get', 'render_min_height']], 0],
        'fill-extrusion-opacity': 0.72,
      },
    });
    if (map.getLayer('building')) map.setLayoutProperty('building', 'visibility', 'none');
  } catch (err) {
    console.warn('[3d] buildings skipped', err);
  }
}

function unlockTilt(map: Map): void {
  enableTerrainNavigation(map);
}

/**
 * Turn terrain, tilt, and rotate on or off.
 * `animate` eases the camera. The first lock on load passes false so the map does not twitch.
 */
export function applyCamera3d(map: Map, on: boolean, animate: boolean): () => void {
  if (on) {
    ensureTerrainSource(map);
    unlockTilt(map);
    try {
      map.setTerrain({ source: TERRAIN_SOURCE_ID, exaggeration: DEFAULT_EXAGGERATION });
    } catch (err) {
      console.warn('[3d] terrain unavailable', err);
    }
    try {
      map.setSky(SKY_ON);
    } catch {
      /* sky is optional */
    }
    try { syncHillshade(map, true, true); } catch { /* hillshade is optional */ }
    try { syncBuildings(map, true); } catch { /* buildings are optional */ }
    const onStyle = () => {
      if (!map.getStyle()) return;
      ensureTerrainSource(map);
      const exaggeration = (map as Map & { __tplExaggeration?: number }).__tplExaggeration
        ?? map.getTerrain()?.exaggeration
        ?? DEFAULT_EXAGGERATION;
      try { map.setTerrain({ source: TERRAIN_SOURCE_ID, exaggeration }); } catch { /* style still settling */ }
      try { map.setSky(SKY_ON); } catch { /* sky is optional */ }
      try { syncHillshade(map, true, true); } catch { /* hillshade is optional */ }
      try { syncBuildings(map, true); } catch { /* buildings are optional */ }
    };
    map.on('style.load', onStyle);
    if (animate && map.getPitch() < 18) {
      map.easeTo({ pitch: VIEW3D_PITCH, duration: 800 });
    }
    return () => {
      map.off('style.load', onStyle);
    };
  }

  try { syncBuildings(map, false); } catch { /* already flat */ }
  try {
    map.setTerrain(null);
  } catch {
    /* already flat */
  }
  try {
    map.setSky(SKY_OFF);
  } catch {
    /* sky is optional */
  }
  const pitched = map.getPitch() > 1 || Math.abs(map.getBearing()) > 1;
  if (animate && pitched) {
    map.easeTo({ pitch: 0, bearing: 0, duration: 650 });
    let locked = false;
    const finish = () => {
      if (locked) return;
      locked = true;
      lockFlat(map);
    };
    map.once('moveend', finish);
    const timer = window.setTimeout(finish, 900);
    return () => {
      map.off('moveend', finish);
      window.clearTimeout(timer);
    };
  }
  if (pitched) map.jumpTo({ pitch: 0, bearing: 0 });
  lockFlat(map);
  return () => {};
}
