/** Towers and wires start here and finish fading in one zoom later. */
export const GRID3D_DETAIL_MIN_ZOOM = 11;
export const GRID3D_DETAIL_FULL_ZOOM = 12;

export function detailModelsActive(zoom: number, mode3d: boolean, realistic: boolean): boolean {
  return mode3d && realistic && zoom >= GRID3D_DETAIL_MIN_ZOOM;
}

/** 0 below zoom 11, about a third at 11, full by zoom 12. */
export function detailFade(zoom: number): number {
  if (!(zoom >= GRID3D_DETAIL_MIN_ZOOM)) return 0;
  if (zoom >= GRID3D_DETAIL_FULL_ZOOM) return 1;
  const t = (zoom - GRID3D_DETAIL_MIN_ZOOM) / (GRID3D_DETAIL_FULL_ZOOM - GRID3D_DETAIL_MIN_ZOOM);
  return 0.35 + 0.65 * t;
}

/**
 * Hide the draped HIFLD ribbons once the 3D lines have finished fading in.
 * During a pan, zoom, or orbit the flat lines stay up so the new ground is not empty.
 */
export function flatLinesHidden(mode3d: boolean, linesLive: boolean, moving = false, zoom = 24): boolean {
  if (moving || !mode3d || !linesLive) return false;
  return detailFade(zoom) >= 0.98;
}

/** Opacity of the flat ribbons while 3D lines fade in. 1 while the camera is moving. */
export function flatLineStrength(mode3d: boolean, linesLive: boolean, moving: boolean, zoom: number): number {
  if (moving || !mode3d || !linesLive) return 1;
  return 1 - detailFade(zoom);
}
