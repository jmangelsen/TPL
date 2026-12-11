import type { MapboxOverlay } from '@deck.gl/mapbox';
import { GRID3D_PICK_LAYER_IDS } from './ids';
import type { GridRecord } from './records';

export function pickGrid3dAsset(overlay: MapboxOverlay | null, x: number, y: number): GridRecord | null {
  if (!overlay) return null;
  try {
    const info = overlay.pickObject({ x, y, radius: 8, layerIds: [...GRID3D_PICK_LAYER_IDS] });
    const record = (info?.object as { record?: GridRecord } | null | undefined)?.record;
    return record ?? null;
  } catch {
    return null;
  }
}
