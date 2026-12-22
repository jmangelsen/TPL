import { AmbientLight, LightingEffect, _SunLight } from '@deck.gl/core';
import type { Map, SkySpecification } from 'maplibre-gl';
import { isCameraMoving, setCameraMoving } from '../map/cameraMotion';
import { perfMark } from '../map/perf';
import { setHillshadeSun } from './hillshade';
import { syncCityScene } from './cityScene';
import { clearNightLayers, syncNightLayers } from './night';
import { ensureVectorGround } from './groundStyle';
import {
  duskFactor,
  effectiveDate,
  localHour,
  nightFactor,
  sunPose,
  type LightPreset,
} from './sun';
import { daylightAllowed, presetShowsDaylight } from '../map/visibleArea';
import { getVisualFilters, subscribeVisualFilters } from '../map/visualFilters';

export interface LightState {
  preset: LightPreset;
  /** Local hour, 0–24, used when preset is `hour`. */
  hour: number;
  /** Experimental deck shadows. Off unless the frame budget can take them. */
  shadows: boolean;
  /** NASA city lights plus street-level glow. */
  cityLights: boolean;
}

let state: LightState = { preset: 'night', hour: 12, shadows: false, cityLights: true };
let daylightOk = false;
const listeners = new Set<() => void>();

export function getLighting(): LightState {
  return state;
}

export function daylightOpen(): boolean {
  return daylightOk;
}

function notify(): void {
  for (const listener of listeners) listener();
}

/** Measured ground area. Daylight presets are forced back to night under 150 sq mi. */
export function noteVisibleGround(areaSqMi: number | null): void {
  const open = daylightAllowed(areaSqMi);
  const was = daylightOk;
  daylightOk = open;
  const showedDay = presetShowsDaylight(state.preset, state.hour);
  if (!open && showedDay) state = { ...state, preset: 'night' };
  if (was !== open || (!open && showedDay)) notify();
}

export function setLighting(patch: Partial<LightState>): void {
  const next = { ...state, ...patch };
  if (!daylightOk && presetShowsDaylight(next.preset, next.hour)) next.preset = 'night';
  state = next;
  notify();
}

export function subscribeLighting(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function mixHex(a: string, b: string, t: number): string {
  const amount = Math.max(0, Math.min(1, t));
  const parse = (hex: string) => {
    const n = parseInt(hex.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  };
  const from = parse(a);
  const to = parse(b);
  const out = from.map((v, i) => Math.round(v + (to[i] - v) * amount));
  return `#${out.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

export function skyFor(altitudeDeg: number, pitch: number): SkySpecification {
  const night = nightFactor(altitudeDeg);
  const dusk = duskFactor(altitudeDeg);
  // High sun is a blue zenith over a pale horizon. A low sun warms the haze.
  const high = Math.max(0, Math.min(1, (altitudeDeg - 6) / 48));
  const daySky = mixHex('#c5ddf0', '#3c86c6', high);
  const dayHorizon = mixHex('#f4dcc0', '#e7f0f7', high);
  const dayFog = mixHex('#e6d3bc', '#c5d5e2', high * 0.55 + 0.45);
  const warm = { sky: '#1a2030', horizon: '#243044', fog: '#141c2c' };
  const dark = { sky: '#070c1c', horizon: '#121a30', fog: '#0c1428' };
  const sky = mixHex(mixHex(daySky, warm.sky, dusk), dark.sky, night);
  const horizon = mixHex(mixHex(dayHorizon, warm.horizon, dusk), dark.horizon, night);
  const fog = mixHex(mixHex(dayFog, warm.fog, dusk), dark.fog, night);
  const pitched = Math.min(1, Math.max(0, pitch) / 75);
  const haze = (1 - high) * (1 - night);
  const air = Math.min(1.6, Math.max(0.2, getVisualFilters().atmosphere));
  const fullNight = night > 0.85;
  return {
    'sky-color': sky,
    'horizon-color': horizon,
    'fog-color': fog,
    'sky-horizon-blend': (0.38 + haze * 0.2 + night * 0.14) * (fullNight ? 0.85 : 1),
    'horizon-fog-blend': (fullNight ? 0.06 : 0.22 + pitched * 0.16 + haze * 0.12) * air,
    'fog-ground-blend': (fullNight ? 0.01 : 0.02 + pitched * 0.1 * (1 - night * 0.45) + haze * 0.04) * air,
    'atmosphere-blend': (0.32 + high * 0.42 + dusk * 0.12 - night * 0.14) * (fullNight ? 1 : air),
  };
}

/** Day lifts the analysis land just enough that hillshade can show ridges. Night stays near black. */
function dayLand(night: number): string {
  return mixHex('#2c3b4c', '#05070a', Math.max(0, Math.min(1, night)));
}

function syncDayLand(map: Map, night: number): void {
  const land = dayLand(night);
  const style = map.getStyle();
  if (!style) return;
  for (const layer of style.layers) {
    try {
      if (layer.type === 'background') map.setPaintProperty(layer.id, 'background-color', land);
      else if (layer.type === 'fill' && layer.id.startsWith('landcover')) map.setPaintProperty(layer.id, 'fill-color', land);
    } catch {
      /* layer has no fill */
    }
  }
}

/** Sun at the camera for the current preset. */
export function cameraSun(map: Map) {
  const center = map.getCenter();
  const date = effectiveDate(state.preset, state.hour, center.lat, center.lng);
  return { date, pose: sunPose(date, center.lat, center.lng), hour: localHour(date) };
}

/** Ambient plus a sun light aimed by suncalc. Shadows stay off unless asked for. */
export function sceneEffects(map: Map): LightingEffect[] {
  const { date, pose } = cameraSun(map);
  const night = nightFactor(pose.altitudeDeg);
  const dusk = duskFactor(pose.altitudeDeg);
  const sunColor: [number, number, number] = night > 0.55
    ? [140, 160, 200]
    : dusk > 0.35
      ? [255, 168, 96]
      : [255, 246, 230];
  const ambientColor: [number, number, number] = night > 0.55 ? [118, 128, 146] : [255, 244, 228];
  const ambient = new AmbientLight({
    color: ambientColor,
    // High enough that a shadow map which misses the terrain cannot turn day into night,
    // and a night lattice still reads as steel instead of a hole in the ground.
    intensity: night > 0.55 ? 0.86 : 0.62,
  });
  const sun = new _SunLight({
    timestamp: date,
    color: sunColor,
    intensity: night > 0.85 ? 0.15 : night > 0.4 ? 0.55 : 1.25,
    _shadow: state.shadows && night < 0.25,
  });
  const effect = new LightingEffect({ ambient, sun });
  if (state.shadows && night < 0.25) effect.shadowColor = [12, 16, 24, 0.42];
  return [effect];
}

/** Sky, fog, hillshade direction, and the night drape for the current camera. */
export function applySceneLighting(map: Map): void {
  const started = performance.now();
  const { pose } = cameraSun(map);
  try {
    map.setSky(skyFor(pose.altitudeDeg, map.getPitch()));
  } catch {
    /* sky is optional */
  }
  try {
    const canvas = map.getCanvas();
    const contrast = getVisualFilters().contrast;
    canvas.style.filter = Math.abs(contrast - 1) < 0.01 ? '' : `contrast(${contrast})`;
  } catch {
    /* canvas not ready */
  }
  try { syncDayLand(map, nightFactor(pose.altitudeDeg)); } catch { /* basemap still loading */ }
  try {
    setHillshadeSun(map, pose.hillshadeDirection, pose.hillshadeAltitude, nightFactor(pose.altitudeDeg));
  } catch {
    /* hillshade is optional */
  }
  try {
    syncNightLayers(map, pose, state.cityLights);
    ensureVectorGround(map, nightFactor(pose.altitudeDeg));
  } catch (err) {
    console.warn('[lighting] night layers', err);
  }
  if (map.getTerrain()) {
    try { syncCityScene(map, nightFactor(pose.altitudeDeg), true); } catch (err) {
      console.warn('[lighting] city scene', err);
    }
  }
  perfMark('lighting', performance.now() - started);
}

/** Keep the scene matched to the camera and the lighting controls. */
export function attachSceneLighting(map: Map): () => void {
  let key = '';
  let frame = 0;
  const apply = () => {
    const center = map.getCenter();
    const next = [
      state.preset,
      state.hour.toFixed(2),
      state.shadows ? 1 : 0,
      state.cityLights ? 1 : 0,
      center.lng.toFixed(2),
      center.lat.toFixed(2),
      map.getPitch().toFixed(0),
      map.getZoom().toFixed(1),
      getVisualFilters().buildingShade.toFixed(2),
    ].join('|');
    if (next === key) return;
    key = next;
    applySceneLighting(map);
  };
  const onMove = () => {
    if (isCameraMoving()) return;
    if (frame) return;
    frame = window.requestAnimationFrame(() => {
      frame = 0;
      if (isCameraMoving()) return;
      apply();
    });
  };
  const onStart = () => setCameraMoving(true);
  const onEnd = () => {
    setCameraMoving(false);
    key = '';
    const run = () => { if (!isCameraMoving()) apply(); };
    const idle = window.requestIdleCallback;
    if (idle) idle(() => run(), { timeout: 320 });
    else window.setTimeout(run, 48);
  };
  apply();
  map.on('movestart', onStart);
  map.on('move', onMove);
  map.on('moveend', onEnd);
  const unsub = subscribeLighting(() => {
    key = '';
    apply();
  });
  const unsubFilters = subscribeVisualFilters(() => {
    key = '';
    apply();
  });
  return () => {
    unsub();
    unsubFilters();
    if (frame) window.cancelAnimationFrame(frame);
    map.off('movestart', onStart);
    map.off('move', onMove);
    map.off('moveend', onEnd);
    try { clearNightLayers(map); } catch { /* map already gone */ }
  };
}
