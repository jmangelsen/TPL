import { DC3D_MODEL_ZOOM } from './types';

/** Extruded halls, yards, and ties. 3D mode only, once the camera is close enough to read a building. */
export function modelsVisible(mode3d: boolean, zoom: number): boolean {
  return mode3d && zoom >= DC3D_MODEL_ZOOM;
}

/**
 * Landmark markers are the far representation, and they stay on in 2D at every zoom
 * because the halls themselves are not drawn on the flat map.
 */
export function markersVisible(mode3d: boolean, zoom: number): boolean {
  return !modelsVisible(mode3d, zoom);
}
