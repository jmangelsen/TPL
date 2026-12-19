import type { Layer } from '@deck.gl/core';
import { drawnGridTowers, setDrawnGridTowers } from '../../../lib/grid3d/towerCover';
import { bumpCityRefresh } from '../../../lib/terrain/cityRefresh';

/**
 * GRID3D HOOK
 * Realistic towers, wires, and plant models append themselves to the deck.gl
 * overlay owned by usePlantColumns. The overlay reads getGrid3dDeckLayers()
 * whenever it rebuilds its layer list.
 */

let current: Layer[] = [];
const listeners = new Set<() => void>();

export function setGrid3dDeckLayers(layers: Layer[]): void {
  current = layers;
  const points: [number, number][] = [];
  for (const layer of layers) {
    const id = String(layer.id);
    if (!id.startsWith('tpl-grid3d-tower-') || id === 'tpl-grid3d-tower-mark') continue;
    const data = (layer.props as { data?: { position?: [number, number, number] }[] }).data;
    if (!Array.isArray(data)) continue;
    for (const row of data) {
      if (row?.position) points.push([row.position[0], row.position[1]]);
    }
  }
  const before = drawnGridTowers();
  const changed = before.length !== points.length || points.some((point, index) => point[0] !== before[index]?.[0] || point[1] !== before[index]?.[1]);
  setDrawnGridTowers(points);
  if (changed) bumpCityRefresh();
  listeners.forEach((fn) => fn());
}

export function getGrid3dDeckLayers(): Layer[] {
  return current;
}

export function subscribeGrid3dDeckLayers(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
