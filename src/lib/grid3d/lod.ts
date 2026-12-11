/** Detailed tower, wire, and plant models. Below this zoom the flat layers stay. */
export const GRID3D_DETAIL_MIN_ZOOM = 13;

export function detailModelsActive(zoom: number, mode3d: boolean, realistic: boolean): boolean {
  return mode3d && realistic && zoom >= GRID3D_DETAIL_MIN_ZOOM;
}

/**
 * Hide the flat HIFLD ribbons only once a seated 3D scene is actually drawing
 * towers or wires. Zoom alone used to blank the grid while terrain was still loading.
 */
export function flatLinesHidden(mode3d: boolean, realistic: boolean, detail: boolean, linesLive: boolean): boolean {
  return mode3d && realistic && detail && linesLive;
}
