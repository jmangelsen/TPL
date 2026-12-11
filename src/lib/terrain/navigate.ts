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
 * Turn and tilt the terrain camera.
 * `around` is accepted so callers can keep passing the pointer anchor.
 * MapLibre drops a bearing or zoom change when easeTo also sets `around` while
 * terrain is on (the turn shows up only on the next drag), so these buttons
 * ease the angle directly. Right-drag still orbits the point under the pointer.
 */
export function orbitBy(
  map: Map,
  bearingDelta: number,
  pitchDelta: number,
  _around: [number, number] | null,
): void {
  map.easeTo({
    bearing: map.getBearing() + bearingDelta,
    pitch: clamp(map.getPitch() + pitchDelta, 0, map.getMaxPitch()),
    duration: 420,
    easing: (t) => 1 - (1 - t) ** 3,
    essential: true,
  });
}

/** Zoom in place. Scroll-wheel zoom still aims at the cursor. */
export function zoomBy(map: Map, delta: number, _around: [number, number] | null): void {
  map.easeTo({
    zoom: clamp(map.getZoom() + delta, map.getMinZoom(), map.getMaxZoom()),
    duration: 380,
    easing: (t) => 1 - (1 - t) ** 3,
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

/** North-up at the default terrain pitch, still looking at the same center. */
/** Ease to a clicked or searched feature without dropping pitch or bearing. */
export function flyToFeature(map: Map, lngLat: [number, number], floorZoom = 12): void {
  try {
    map.flyTo({
      center: lngLat,
      zoom: Math.max(map.getZoom(), floorZoom),
      pitch: map.getPitch(),
      bearing: map.getBearing(),
      duration: 1000,
      essential: true,
    });
  } catch {
    /* map already removed */
  }
}

export function resetOrbit(map: Map, _around: [number, number] | null): void {
  map.easeTo({
    bearing: 0,
    pitch: VIEW3D_PITCH,
    zoom: map.getZoom(),
    duration: 480,
    essential: true,
  });
}
