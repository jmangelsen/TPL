import type { Layer } from '@deck.gl/core';

/**
 * DC3D HOOK
 * Campus models share the deck.gl overlay owned by usePlantColumns.
 * A second interleaved overlay would replace that one.
 */

let current: Layer[] = [];
const listeners = new Set<() => void>();

export function setDc3dDeckLayers(layers: Layer[]): void {
  if (layers.length === 0 && current.length === 0) return;
  current = layers;
  listeners.forEach((fn) => fn());
}

export function getDc3dDeckLayers(): Layer[] {
  return current;
}

export function subscribeDc3dDeckLayers(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
