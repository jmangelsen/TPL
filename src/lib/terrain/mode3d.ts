import type { ExpressionSpecification, Map } from 'maplibre-gl';
import { TX_BAND_DEFS, liftRoadNames } from '../gridTheme';
import { VOLTAGE_COLOR_EXPR } from '../gridStyle';
import { clampReliefSlider, exaggerationForZoom } from './analysis';
import { clampMeshExaggeration } from './meshClamp';
import { forgetSavedRelief } from './relief';
import { ensureTerrainSource, TERRAIN_SOURCE_ID } from './dem';
import { noteTerrainView } from './gradeDem';
import { cityFilters, clearCityScene, setCityBuildings, syncCityScene } from './cityScene';
import { setHillshadeSun, syncHillshade } from './hillshade';
import { clearRangeRelief, syncRangeRelief } from './rangeRelief';
import { clearPeakLayer } from './horizon';
import { watchTerrainLoads } from './drawnElevation';
import { sharpenDistantTerrain } from './terrainLod';
import { sharpenTerrainDrape } from './groundStyle';
import { attachSceneLighting, skyFor } from './lighting';
import { clearNightLayers } from './night';

type TerrainMap = Map & {
  __tplCloseExaggeration?: number;
  __tplExaggeration?: number;
  __tplReliefTouched?: boolean;
  __tplTerrainError?: string;
  __tplFillOpacity?: Record<string, unknown>;
};

/** Keyless Terrarium DEM. Same source as hillshade. No env var. True scale on every load. */
export const DEFAULT_EXAGGERATION = 1;
export const MIN_EXAGGERATION = 1;
export const MAX_EXAGGERATION = 3;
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

const SKY_ON = skyFor(58, 58);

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
      // At a close pitch the line label lands on the yard face. The line color still carries voltage.
      const close = on && map.getZoom() >= 16;
      map.setLayoutProperty('tx-voltage-labels', 'visibility', close ? 'none' : 'visible');
      map.setPaintProperty('tx-voltage-labels', 'text-translate-anchor', 'viewport');
      map.setPaintProperty('tx-voltage-labels', 'text-translate', on ? [0, -28] : [0, 0]);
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

/** Relief slider. The mesh uses this value at every zoom; nothing ramps it. */
export function setCloseInExaggeration(map: Map, closeIn: number, touched = false): void {
  const host = map as TerrainMap;
  host.__tplCloseExaggeration = clampReliefSlider(closeIn);
  if (touched) host.__tplReliefTouched = true;
}

/**
 * Apply the slider. Skips setTerrain when the mesh is already within 0.02×
 * so a scroll-zoom does not rebuild the terrain every frame.
 * The value passed to MapLibre is clamped to >= 0. A negative number makes
 * MapLibre reject the terrain and the basemap goes black.
 */
export function syncMeshExaggeration(map: Map, reapply = false): number {
  const host = map as TerrainMap;
  const closeIn = host.__tplCloseExaggeration ?? DEFAULT_EXAGGERATION;
  const next = clampMeshExaggeration(exaggerationForZoom(map.getZoom(), closeIn));
  host.__tplExaggeration = next;
  const current = map.getTerrain()?.exaggeration;
  if (!map.getTerrain()) return next;
  try { sharpenTerrainDrape(map); } catch { /* drape optional */ }
  try { sharpenDistantTerrain(map); watchTerrainLoads(map); } catch { /* terrain not up yet */ }
  if (current == null || !Number.isFinite(current) || current < 1) {
    applyExaggeration(map, next);
    return next;
  }
  if (Math.abs(current - next) <= 0.02) return next;
  if (!reapply && (map.isZooming() || map.isMoving())) return next;
  easeTerrain(map, current, next);
  return next;
}

function applyExaggeration(map: Map, value: number): void {
  const host = map as TerrainMap;
  const safe = clampMeshExaggeration(value);
  try {
    map.setTerrain({ source: TERRAIN_SOURCE_ID, exaggeration: safe });
    host.__tplTerrainError = '';
    host.__tplExaggeration = safe;
  } catch (err) {
    host.__tplTerrainError = err instanceof Error ? err.message : 'terrain failed';
    console.warn('[terrain] exaggeration update failed', err);
  }
}

function easeTerrain(map: Map, from: number, to: number): void {
  const host = map as TerrainMap & { __tplExaggerationEase?: number };
  if (host.__tplExaggerationEase) window.cancelAnimationFrame(host.__tplExaggerationEase);
  const target = clampMeshExaggeration(to);
  const start = Number.isFinite(from) && from >= 1 ? clampMeshExaggeration(from) : target;
  if (Math.abs(target - start) <= 0.02) {
    applyExaggeration(map, target);
    return;
  }
  const started = performance.now();
  const step = (now: number) => {
    const t = Math.min(1, (now - started) / 320);
    const eased = 1 - (1 - t) ** 3;
    applyExaggeration(map, start + (target - start) * eased);
    host.__tplExaggerationEase = t < 1 ? window.requestAnimationFrame(step) : 0;
  };
  host.__tplExaggerationEase = window.requestAnimationFrame(step);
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
    // Vector ground and water stay painted. The fade is only for the stress sheets
    // and the old hatched landcover, which the vector layers replace.
    if (id === 'water' || id === 'tpl-landcover' || id === 'tpl-landuse' || id === 'water-lakes-fill') continue;
    const waterFill = id.startsWith('water');
    const sheet = SHEET_IDS.has(id) || id.startsWith('landcover') || id.startsWith('landuse') || id.startsWith('live-') || waterFill;
    if (!sheet) continue;
    if (on) {
      if (host.__tplFillOpacity[id] === undefined) {
        try { host.__tplFillOpacity[id] = map.getPaintProperty(id, 'fill-opacity'); }
        catch { host.__tplFillOpacity[id] = 1; }
      }
      // Basemap water draped across a bank becomes a dark vertical wall. Drop it.
      const faded = id === 'water-stress-fill' ? 0.08
        : id === 'water-lakes-fill' ? 0.12
        : id.startsWith('live-') ? 0.06
        : id === 'water' ? 0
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
  // County and state lines drape as a long pale stroke across the plains.
  for (const layer of map.getStyle()?.layers ?? []) {
    if (layer.type !== 'line' || !layer.id.startsWith('boundary')) continue;
    try { map.setLayoutProperty(layer.id, 'visibility', on ? 'none' : 'visible'); } catch { /* optional */ }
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
  const pan = map.dragPan as { enable: (options?: object) => void };
  pan.enable({
    linearity: 0.25,
    easing: (t: number) => 1 - (1 - t) ** 3,
    maxSpeed: 1400,
    deceleration: 2200,
  });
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

/**
 * Plain building masses live in the deck overlay. Drop any older extrusion
 * so a facade pattern cannot come back, and show or hide the masses.
 */
export function syncBuildings(map: Map, on: boolean): void {
  if (map.getLayer(BUILDING_LAYER)) {
    try { map.removeLayer(BUILDING_LAYER); } catch { /* already gone */ }
  }
  try { setCityBuildings(map, on); } catch { /* city scene is optional */ }
  if (on) {
    try { syncCityScene(map); } catch { /* streets follow the lighting pass */ }
    try { seatBuildingsUnderLines(map); } catch { /* deck order is optional */ }
  }
  reapplyPlantBuildingMask(map);
}

/** Grid plants drop basemap extrusions over a modeled site, when that layer still exists. */
function reapplyPlantBuildingMask(map: Map): void {
  if (!map.getLayer(BUILDING_LAYER)) return;
  void import('../grid3d/drape').then((mod) => {
    try { mod.reapplyBasemapBuildingMask(map); } catch { /* mask is optional */ }
  });
}

/** Keep building masses under transmission lines, and the deck overlay above both. */
export function seatBuildingsUnderLines(map: Map): void {
  const layers = map.getStyle()?.layers ?? [];
  if (map.getLayer(BUILDING_LAYER)) {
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
  }
  if (map.getLayer('deck-layer-group-last')) {
    try { map.moveLayer('deck-layer-group-last'); } catch { /* overlay not ready */ }
  }
  try { liftRoadNames(map); } catch { /* names follow the overlay */ }
}

function unlockTilt(map: Map): void {
  enableTerrainNavigation(map);
}

/**
 * A center elevation of 0 is an unloaded tile, not the plains. Leave the
 * in-flight DEM tiles alone. Dropping the cache aborts the fetch that would
 * have given the mesh a real height.
 */
function watchTerrainSettle(map: Map): void {
  const host = map as Map & { __tplDemSettle?: boolean };
  if (host.__tplDemSettle) return;
  host.__tplDemSettle = true;
  window.setTimeout(() => {
    try { map.triggerRepaint(); } catch { /* map already removed */ }
  }, 12000);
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
    try {
      const next = forgetSavedRelief(
        typeof localStorage !== 'undefined' ? localStorage : null,
        typeof location !== 'undefined' ? location.href : '',
      );
      const here = typeof location !== 'undefined' ? `${location.pathname}${location.search}${location.hash}` : '';
      if (next && here && next !== here && typeof history !== 'undefined') history.replaceState(null, '', next);
    } catch { /* storage or the URL is unavailable */ }
    if (!host.__tplReliefTouched) host.__tplCloseExaggeration = DEFAULT_EXAGGERATION;
    try {
      const exaggeration = clampMeshExaggeration(exaggerationForZoom(map.getZoom(), host.__tplCloseExaggeration));
      host.__tplExaggeration = exaggeration;
      map.setTerrain({ source: TERRAIN_SOURCE_ID, exaggeration });
      noteTerrainView(map);
      const hostView = map as Map & { __tplTerrainView?: boolean };
      if (!hostView.__tplTerrainView) {
        hostView.__tplTerrainView = true;
        map.on('move', () => noteTerrainView(map));
      }
      watchTerrainSettle(map);
      sharpenTerrainDrape(map);
      sharpenDistantTerrain(map);
      watchTerrainLoads(map);
      host.__tplTerrainError = '';
    } catch (err) {
      host.__tplTerrainError = err instanceof Error ? err.message : 'terrain failed';
      console.warn('[3d] terrain unavailable', err);
    }
    try { syncHillshade(map, true, true); } catch { /* hillshade is optional */ }
    try { syncRangeRelief(map); } catch { /* hypsometry is optional */ }
    try { syncBuildings(map, cityFilters().buildings); } catch { /* buildings are optional */ }
    try { syncDrapedSheets(map, true); } catch { /* fills are optional */ }
    let detachLight = () => {};
    try { detachLight = attachSceneLighting(map); } catch { /* lighting is optional */ }
    const onStyle = () => {
      if (!map.getStyle()) return;
      ensureTerrainSource(map);
      try { syncMeshExaggeration(map, true); } catch { /* style still settling */ }
      try { syncHillshade(map, true, true); } catch { /* hillshade is optional */ }
      try { syncRangeRelief(map); } catch { /* hypsometry is optional */ }
      try { syncBuildings(map, cityFilters().buildings); } catch { /* buildings are optional */ }
      try { syncDrapedSheets(map, true); } catch { /* fills are optional */ }
      try { detachLight(); } catch { /* replace the camera listener */ }
      try { detachLight = attachSceneLighting(map); } catch { /* lighting is optional */ }
    };
    const onZoom = () => {
      syncMeshExaggeration(map);
      try { syncVoltageLift(map, true); } catch { /* labels are optional */ }
    };
    const onZoomEnd = () => {
      syncMeshExaggeration(map, true);
      try { syncVoltageLift(map, true); } catch { /* labels are optional */ }
    };
    const onIdle = () => {
      try { syncDrapedSheets(map, true); } catch { /* fills are optional */ }
      // The rock raster waits for a seated mesh, so it has to be asked for again after the DEM arrives.
      try { syncHillshade(map, true, true); } catch { /* hillshade is optional */ }
      try { syncVoltageLift(map, true); } catch { /* labels are optional */ }
    };
    map.on('style.load', onStyle);
    map.on('zoom', onZoom);
    map.on('zoomend', onZoomEnd);
    map.on('idle', onIdle);
    if (animate && map.getPitch() < 18) {
      map.easeTo({ pitch: VIEW3D_PITCH, duration: 1100 });
    }
    return () => {
      map.off('style.load', onStyle);
      map.off('zoom', onZoom);
      map.off('zoomend', onZoomEnd);
      map.off('idle', onIdle);
      detachLight();
    };
  }

  try { syncDrapedSheets(map, false); } catch { /* already flat */ }

  try { syncBuildings(map, false); } catch { /* already flat */ }
  try { clearRangeRelief(map); } catch { /* already flat */ }
  try { clearPeakLayer(map); } catch { /* already flat */ }
  try { clearCityScene(map); } catch { /* already flat */ }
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
