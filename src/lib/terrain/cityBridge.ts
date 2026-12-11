import type { Layer } from '@deck.gl/core';

/**
 * Building masses append themselves to the deck.gl overlay owned by usePlantColumns.
 * The overlay reads getCityDeckLayers() whenever it rebuilds.
 */

let current: Layer[] = [];
const listeners = new Set<() => void>();

export function setCityDeckLayers(layers: Layer[]): void {
  current = layers;
  listeners.forEach((fn) => fn());
}

export function getCityDeckLayers(): Layer[] {
  return current;
}

export function subscribeCityDeckLayers(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
