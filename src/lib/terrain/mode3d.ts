import type { ExpressionSpecification, Map } from 'maplibre-gl';
import { TX_BAND_DEFS } from '../gridTheme';
import { VOLTAGE_COLOR_EXPR } from '../gridStyle';
import { exaggerationForZoom } from './analysis';
import { ensureTerrainSource, TERRAIN_SOURCE_ID } from './dem';
import { setHillshadeSun, syncHillshade } from './hillshade';
import { attachSceneLighting } from './lighting';
import { clearNightLayers } from './night';

type TerrainMap = Map & {
  __tplCloseExaggeration?: number;
  __tplExaggeration?: number;
  __tplTerrainError?: string;
  __tplFillOpacity?: Record<string, unknown>;
};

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
      on ? (VOLTAGE_COLOR_EXPR as ExpressionSpecification) : '#C4CBD3',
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

/** Close-in exaggeration from the terrain slider. The mesh multiplies the zoom curve by this. */
export function setCloseInExaggeration(map: Map, closeIn: number): void {
  (map as TerrainMap).__tplCloseExaggeration = closeIn;
}

/**
 * Apply the zoom curve. Skips setTerrain when the mesh is already within 0.02×
 * so a scroll-zoom does not rebuild the terrain every frame.
 */
export function syncMeshExaggeration(map: Map, reapply = false): number {
  const host = map as TerrainMap;
  const closeIn = host.__tplCloseExaggeration ?? DEFAULT_EXAGGERATION;
  const next = exaggerationForZoom(map.getZoom(), closeIn);
  host.__tplExaggeration = next;
  const current = map.getTerrain()?.exaggeration;
  if (reapply || (map.getTerrain() && (current == null || Math.abs(current - next) > 0.02))) {
    try {
      map.setTerrain({ source: TERRAIN_SOURCE_ID, exaggeration: next });
      host.__tplTerrainError = '';
    } catch (err) {
      host.__tplTerrainError = err instanceof Error ? err.message : 'terrain failed';
      console.warn('[terrain] exaggeration update failed', err);
    }
  }
  return next;
}

const SHEET_IDS = new Set(['water-lakes-fill', 'water-stress-fill']);

/**
 * In 3D, lake and basin fills and the basemap landcover become a muddy sheet over the mesh.
 * Drop them to a trace and restore the previous opacity in 2D. Outlines stay.
 */
export function syncDrapedSheets(map: Map, on: boolean): void {
  const host = map as TerrainMap;
  host.__tplFillOpacity = host.__tplFillOpacity || {};
  const ids = new Set<string>();
  for (const layer of map.getStyle()?.layers ?? []) {
    if (layer.type === 'fill') ids.add(layer.id);
  }
  for (const id of ['water-lakes-fill', 'water-stress-fill', 'live-drought-fill', 'live-stress-fill', 'live-alerts-fill', 'live-fires-fill', 'live-psps-fill', 'live-outages-fill']) {
    if (map.getLayer(id)) ids.add(id);
  }
  for (const id of ids) {
    if (!map.getLayer(id)) continue;
    const sheet = SHEET_IDS.has(id) || id.startsWith('landcover') || id.startsWith('landuse') || id.startsWith('live-');
    if (!sheet) continue;
    if (on) {
      if (host.__tplFillOpacity[id] === undefined) {
        try { host.__tplFillOpacity[id] = map.getPaintProperty(id, 'fill-opacity'); }
        catch { host.__tplFillOpacity[id] = 1; }
      }
      const faded = id === 'water-stress-fill' ? 0.08
        : id === 'water-lakes-fill' ? 0.12
        : id.startsWith('live-') ? 0.06
        : 0.02;
      try {
        if (map.getPaintProperty(id, 'fill-opacity') !== faded) map.setPaintProperty(id, 'fill-opacity', faded);
      } catch (err) { console.warn('[terrain] sheet opacity', id, err); }
    } else if (host.__tplFillOpacity[id] !== undefined) {
      try { map.setPaintProperty(id, 'fill-opacity', host.__tplFillOpacity[id] as never); } catch { /* already gone */ }
    }
  }
  if (map.getLayer('water-lakes-outline')) {
    try { map.setPaintProperty('water-lakes-outline', 'line-opacity', on ? 0.85 : 1); } catch { /* optional */ }
  }
  if (map.getLayer('water-stress-outline')) {
    try { map.setPaintProperty('water-stress-outline', 'line-opacity', on ? 0.75 : 0.4); } catch { /* optional */ }
  }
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
    seatBuildingsUnderLines(map);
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
    seatBuildingsUnderLines(map);
  } catch (err) {
    console.warn('[3d] buildings skipped', err);
  }
}

/** Keep building masses under transmission lines, and the deck overlay above both. */
export function seatBuildingsUnderLines(map: Map): void {
  if (!map.getLayer(BUILDING_LAYER)) return;
  const layers = map.getStyle()?.layers ?? [];
  const anchor = layers.find((layer) =>
    layer.id.startsWith('tx-')
    || layer.id.startsWith('context-transmission')
    || layer.id === 'tpl-grid3d-fallback-lines',
  );
  const buildingAt = layers.findIndex((layer) => layer.id === BUILDING_LAYER);
  const anchorAt = anchor ? layers.findIndex((layer) => layer.id === anchor.id) : -1;
  if (anchor && buildingAt > anchorAt) {
    try { map.moveLayer(BUILDING_LAYER, anchor.id); } catch { /* style settling */ }
  }
  if (map.getLayer('deck-layer-group-last')) {
    try { map.moveLayer('deck-layer-group-last'); } catch { /* overlay not ready */ }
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
    const host = map as TerrainMap;
    if (host.__tplCloseExaggeration == null) host.__tplCloseExaggeration = DEFAULT_EXAGGERATION;
    try {
      const exaggeration = exaggerationForZoom(map.getZoom(), host.__tplCloseExaggeration);
      host.__tplExaggeration = exaggeration;
      map.setTerrain({ source: TERRAIN_SOURCE_ID, exaggeration });
      host.__tplTerrainError = '';
    } catch (err) {
      host.__tplTerrainError = err instanceof Error ? err.message : 'terrain failed';
      console.warn('[3d] terrain unavailable', err);
    }
    try { syncHillshade(map, true, true); } catch { /* hillshade is optional */ }
    try { syncBuildings(map, true); } catch { /* buildings are optional */ }
    try { syncDrapedSheets(map, true); } catch { /* fills are optional */ }
    let detachLight = () => {};
    try { detachLight = attachSceneLighting(map); } catch { /* lighting is optional */ }
    const onStyle = () => {
      if (!map.getStyle()) return;
      ensureTerrainSource(map);
      try { syncMeshExaggeration(map, true); } catch { /* style still settling */ }
      try { syncHillshade(map, true, true); } catch { /* hillshade is optional */ }
      try { syncBuildings(map, true); } catch { /* buildings are optional */ }
      try { syncDrapedSheets(map, true); } catch { /* fills are optional */ }
      try { detachLight(); } catch { /* replace the camera listener */ }
      try { detachLight = attachSceneLighting(map); } catch { /* lighting is optional */ }
    };
    const onZoom = () => { syncMeshExaggeration(map); };
    const onIdle = () => { try { syncDrapedSheets(map, true); } catch { /* fills are optional */ } };
    map.on('style.load', onStyle);
    map.on('zoom', onZoom);
    map.on('idle', onIdle);
    if (animate && map.getPitch() < 18) {
      map.easeTo({ pitch: VIEW3D_PITCH, duration: 1100 });
    }
    return () => {
      map.off('style.load', onStyle);
      map.off('zoom', onZoom);
      map.off('idle', onIdle);
      detachLight();
    };
  }

  try { syncDrapedSheets(map, false); } catch { /* already flat */ }

  try { syncBuildings(map, false); } catch { /* already flat */ }
  try { clearNightLayers(map); } catch { /* already flat */ }
  try { setHillshadeSun(map, 315, 40, 0); } catch { /* hillshade is optional */ }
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
    map.easeTo({ pitch: 0, bearing: 0, duration: 900 });
    let locked = false;
    const finish = () => {
      if (locked) return;
      locked = true;
      lockFlat(map);
    };
    map.once('moveend', finish);
    const timer = window.setTimeout(finish, 1200);
    return () => {
      map.off('moveend', finish);
      window.clearTimeout(timer);
    };
  }
  if (pitched) map.jumpTo({ pitch: 0, bearing: 0 });
  lockFlat(map);
  return () => {};
}
