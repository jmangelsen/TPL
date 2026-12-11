import type { Map } from 'maplibre-gl';
import { VIEW3D_PITCH } from './mode3d';

type DrawMap = Map & { __tplDraw?: boolean };

export function setTerrainDrawing(map: Map, drawing: boolean): void {
  (map as DrawMap).__tplDraw = drawing;
}

export function isTerrainDrawing(map: Map): boolean {
  return Boolean((map as DrawMap).__tplDraw);
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

/**
 * Turn and tilt while holding `around` on its current screen pixel.
 * MapLibre keeps that lng/lat (on the terrain, when terrain is on) fixed for the gesture.
 * With no anchor, the hold is the terrain under the middle of the view.
 */
export function orbitBy(
  map: Map,
  bearingDelta: number,
  pitchDelta: number,
  around: [number, number] | null,
): void {
  const pivot = around ?? [map.getCenter().lng, map.getCenter().lat];
  map.easeTo({
    bearing: map.getBearing() + bearingDelta,
    pitch: clamp(map.getPitch() + pitchDelta, 0, map.getMaxPitch()),
    zoom: map.getZoom(),
    around: pivot,
    duration: 320,
    essential: true,
  });
}

/** Zoom toward a point. Scroll-wheel zoom already does this; the on-screen buttons use the same anchor. */
export function zoomBy(map: Map, delta: number, around: [number, number] | null): void {
  const pivot = around ?? [map.getCenter().lng, map.getCenter().lat];
  map.easeTo({
    zoom: clamp(map.getZoom() + delta, map.getMinZoom(), map.getMaxZoom()),
    around: pivot,
    duration: 280,
    essential: true,
  });
}

type OrbitHost = Map & { __tplMiddleOff?: () => void };

/**
 * Middle-button drag orbits the ground under the cursor: horizontal movement
 * changes bearing, vertical movement changes pitch. preventDefault stops the
 * browser autoscroll cursor. Right-drag, Ctrl-drag, and wheel zoom are untouched.
 */
export function attachMiddleOrbit(map: Map): void {
  const host = map as OrbitHost;
  host.__tplMiddleOff?.();
  const canvas = map.getCanvasContainer();
  let drag: { x: number; y: number; lng: number; lat: number } | null = null;
  const down = (event: MouseEvent) => {
    if (event.button !== 1) return;
    event.preventDefault();
    const rect = map.getCanvas().getBoundingClientRect();
    const point = map.unproject([event.clientX - rect.left, event.clientY - rect.top]);
    drag = { x: event.clientX, y: event.clientY, lng: point.lng, lat: point.lat };
  };
  const move = (event: MouseEvent) => {
    if (!drag || (event.buttons & 4) === 0) return;
    event.preventDefault();
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    drag.x = event.clientX;
    drag.y = event.clientY;
    map.easeTo({
      bearing: map.getBearing() + dx * 0.45,
      pitch: clamp(map.getPitch() - dy * 0.35, 0, map.getMaxPitch()),
      around: [drag.lng, drag.lat],
      duration: 0,
      essential: true,
    });
  };
  const up = (event: MouseEvent) => {
    if (event.button === 1) drag = null;
  };
  const aux = (event: MouseEvent) => {
    if (event.button === 1) event.preventDefault();
  };
  canvas.addEventListener('mousedown', down);
  window.addEventListener('mousemove', move);
  window.addEventListener('mouseup', up);
  canvas.addEventListener('auxclick', aux);
  host.__tplMiddleOff = () => {
    canvas.removeEventListener('mousedown', down);
    window.removeEventListener('mousemove', move);
    window.removeEventListener('mouseup', up);
    canvas.removeEventListener('auxclick', aux);
    host.__tplMiddleOff = undefined;
  };
}

export function detachMiddleOrbit(map: Map): void {
  (map as OrbitHost).__tplMiddleOff?.();
}

/** North-up, default terrain pitch, still looking at the same anchor. */
export function resetOrbit(map: Map, around: [number, number] | null): void {
  const pivot = around ?? [map.getCenter().lng, map.getCenter().lat];
  map.easeTo({
    bearing: 0,
    pitch: VIEW3D_PITCH,
    zoom: map.getZoom(),
    around: pivot,
    duration: 480,
    essential: true,
  });
}
