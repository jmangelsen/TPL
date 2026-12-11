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
    duration: 320,
    essential: true,
  });
}

/** Zoom in place. Scroll-wheel zoom still aims at the cursor. */
export function zoomBy(map: Map, delta: number, _around: [number, number] | null): void {
  map.easeTo({
    zoom: clamp(map.getZoom() + delta, map.getMinZoom(), map.getMaxZoom()),
    duration: 280,
    essential: true,
  });
}

/** North-up at the default terrain pitch, still looking at the same center. */
export function resetOrbit(map: Map, _around: [number, number] | null): void {
  map.easeTo({
    bearing: 0,
    pitch: VIEW3D_PITCH,
    zoom: map.getZoom(),
    duration: 480,
    essential: true,
  });
}
