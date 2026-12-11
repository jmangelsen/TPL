import type { Layer } from '@deck.gl/core';

/**
 * Night point lights append themselves to the deck.gl overlay owned by
 * usePlantColumns. The overlay reads getNightDeckLayers() whenever it rebuilds.
 */

let current: Layer[] = [];
const listeners = new Set<() => void>();

export function setNightDeckLayers(layers: Layer[]): void {
  current = layers;
  listeners.forEach((fn) => fn());
}

export function getNightDeckLayers(): Layer[] {
  return current;
}

export function subscribeNightDeckLayers(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
