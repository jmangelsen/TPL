/**
 * Towers the grid pipeline has already seated.
 * The place extract uses this so it does not draw a second tower, outline,
 * or conductor on the same mapped structure.
 */

import { haversineM, type LngLat } from './geo';

let points: LngLat[] = [];
let revision = 0;

export function setDrawnGridTowers(next: LngLat[]): void {
  points = next;
  revision += 1;
}

export function drawnGridTowers(): LngLat[] {
  return points;
}

export function drawnGridTowerRevision(): number {
  return revision;
}

/** True when a grid tower already stands on this mapped point. */
export function nearDrawnGridTower(lng: number, lat: number, maxM = 8): boolean {
  for (const point of points) {
    if (haversineM([lng, lat], point) <= maxM) return true;
  }
  return false;
}
