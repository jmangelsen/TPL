import type { Layer } from '@deck.gl/core';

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
  listeners.forEach((fn) => fn());
}

export function getGrid3dDeckLayers(): Layer[] {
  return current;
}

export function subscribeGrid3dDeckLayers(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
