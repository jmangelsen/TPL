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

export interface LightState {
  preset: LightPreset;
  /** Local hour, 0–24, used when preset is `hour`. */
  hour: number;
  /** Experimental deck shadows. Off unless the frame budget can take them. */
  shadows: boolean;
  /** NASA city lights plus street-level glow. */
  cityLights: boolean;
}

let state: LightState = { preset: 'day', hour: 12, shadows: false, cityLights: true };
const listeners = new Set<() => void>();

export function getLighting(): LightState {
  return state;
}

export function setLighting(patch: Partial<LightState>): void {
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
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
  const day = { sky: '#061018', horizon: '#24344a', fog: '#121a24' };
  const warm = { sky: '#2a1424', horizon: '#c46a3a', fog: '#3a221c' };
  const dark = { sky: '#010206', horizon: '#060a10', fog: '#02040a' };
  const sky = mixHex(mixHex(day.sky, warm.sky, dusk), dark.sky, night);
  const horizon = mixHex(mixHex(day.horizon, warm.horizon, dusk), dark.horizon, night);
  const fog = mixHex(mixHex(day.fog, warm.fog, dusk), dark.fog, night);
  const pitched = Math.min(1, Math.max(0, pitch) / 75);
  return {
    'sky-color': sky,
    'horizon-color': horizon,
    'fog-color': fog,
    'sky-horizon-blend': 0.62 + night * 0.06,
    'horizon-fog-blend': 0.22 + pitched * 0.14,
    'fog-ground-blend': 0.04 + pitched * 0.14 * (1 - night * 0.4),
    'atmosphere-blend': 0.38 + (1 - night) * 0.16,
  };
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
  const ambientColor: [number, number, number] = night > 0.55 ? [64, 78, 112] : [255, 244, 228];
  const ambient = new AmbientLight({
    color: ambientColor,
    intensity: 0.28 + night * 0.42,
  });
  const sun = new _SunLight({
    timestamp: date,
    color: sunColor,
    intensity: night > 0.85 ? 0.08 : night > 0.4 ? 0.4 : 1.15,
    _shadow: state.shadows && night < 0.25,
  });
  return [new LightingEffect({ ambient, sun })];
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
  return () => {
    unsub();
    if (frame) window.cancelAnimationFrame(frame);
    map.off('movestart', onStart);
    map.off('move', onMove);
    map.off('moveend', onEnd);
    try { clearNightLayers(map); } catch { /* map already gone */ }
  };
}
