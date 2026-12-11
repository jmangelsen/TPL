import type { DcGeometryCampus } from './types';

let pending: Promise<DcGeometryCampus[]> | null = null;

/** Footprints, substations, and ties. Fetched the first time 3D mode turns on. */
export function loadDc3dGeometry(): Promise<DcGeometryCampus[]> {
  if (!pending) {
    pending = fetch('/data/dc3d/geometry.json').then((res) => {
      if (!res.ok) throw new Error(`dc3d geometry ${res.status}`);
      return res.json() as Promise<DcGeometryCampus[]>;
    });
  }
  return pending;
}
