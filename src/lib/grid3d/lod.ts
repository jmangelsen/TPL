/** Detailed tower, wire, and plant models. Below this zoom the flat layers stay. */
export const GRID3D_DETAIL_MIN_ZOOM = 13;

export function detailModelsActive(zoom: number, mode3d: boolean, realistic: boolean): boolean {
  return mode3d && realistic && zoom >= GRID3D_DETAIL_MIN_ZOOM;
}
