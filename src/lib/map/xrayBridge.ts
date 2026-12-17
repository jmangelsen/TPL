import type { Layer } from '@deck.gl/core';

let current: Layer[] = [];
const listeners = new Set<() => void>();

export function setXrayDeckLayers(layers: Layer[]): void {
  current = layers;
  listeners.forEach((fn) => fn());
}

export function getXrayDeckLayers(): Layer[] {
  return current;
}

export function subscribeXrayDeckLayers(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
