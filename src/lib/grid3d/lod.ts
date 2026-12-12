/** Detailed tower, wire, and plant models. Below this zoom the flat layers stay. */
export const GRID3D_DETAIL_MIN_ZOOM = 13;

export function detailModelsActive(zoom: number, mode3d: boolean, realistic: boolean): boolean {
  return mode3d && realistic && zoom >= GRID3D_DETAIL_MIN_ZOOM;
}

/**
 * Hide the draped HIFLD ribbons once a smoothed chord or a seated span is
 * actually drawing. Zoom alone used to blank the grid while terrain was still loading.
 * During a pan, zoom, or orbit the flat lines stay up so the new ground is not empty.
 */
export function flatLinesHidden(mode3d: boolean, linesLive: boolean, moving = false): boolean {
  if (moving) return false;
  return mode3d && linesLive;
}
