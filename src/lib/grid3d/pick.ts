import type { MapboxOverlay } from '@deck.gl/mapbox';
import { GRID3D_PICK_LAYER_IDS } from './ids';
import type { GridRecord } from './records';

export function pickGrid3dAsset(overlay: MapboxOverlay | null, x: number, y: number, radius = 8): GridRecord | null {
  return pickGrid3dHit(overlay, x, y, radius)?.record ?? null;
}

export function pickGrid3dHit(
  overlay: MapboxOverlay | null,
  x: number,
  y: number,
  radius = 8,
): { record: GridRecord | null; layerId: string } | null {
  if (!overlay) return null;
  try {
    const info = overlay.pickObject({ x, y, radius, layerIds: [...GRID3D_PICK_LAYER_IDS, 'tpl-grid3d-hifld', 'tpl-place-conductors'] });
    if (!info) return null;
    const record = (info.object as { record?: GridRecord } | null | undefined)?.record ?? null;
    return { record, layerId: String(info.layer?.id || '') };
  } catch {
    return null;
  }
}
