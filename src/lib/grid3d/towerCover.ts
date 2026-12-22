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

/**
 * True when a grid tower already stands on this mapped point.
 * OSM often drops the place node 8–14 m off the grid structure at a junction,
 * which drew a second lattice on the same corner. 16 m covers that pair and
 * still leaves the next tower along the span.
 */
export function nearDrawnGridTower(lng: number, lat: number, maxM = 16): boolean {
  for (const point of points) {
    if (haversineM([lng, lat], point) <= maxM) return true;
  }
  return false;
}
