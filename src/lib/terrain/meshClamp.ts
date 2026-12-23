import { RELIEF_MAX, RELIEF_MIN } from './analysis';

/**
 * Exaggeration passed to map.setTerrain.
 * MapLibre's minimum is 0, and a negative value makes it reject the terrain
 * and blank the basemap. The slider is 1×–3×, so the mesh never uses 0 either.
 * Hillshade has its own 0–1 clamp and must not call this.
 */
export function clampMeshExaggeration(value: number): number {
  if (!Number.isFinite(value)) return RELIEF_MIN;
  return Math.min(RELIEF_MAX, Math.max(RELIEF_MIN, value));
}

/** Hillshade intensity. The style spec allows 0 through 1, and nothing above 1. */
export function clampHillshadeExaggeration(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0.05;
  return Math.min(1, value);
}
