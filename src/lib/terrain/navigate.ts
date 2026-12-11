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
