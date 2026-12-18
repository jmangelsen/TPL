/**
 * Warm light on the valley floor and the lower slope behind a lit town.
 * A ridge above that town, and any land with no town nearby, stays dark.
 * There is no uniform wash.
 */

import { haversineM } from '../grid3d/geo';
import { MARBLE_FLOOR, marbleLuma } from '../terrain/blackMarble';

export const SPILL_RADIUS_M = 11000;
export const RIDGE_ABOVE_M = 180;
export const SLOPE_BAND_M = 70;
export const TOWN_RADIANCE = 0.22;

export interface ReliefCell {
  lng: number;
  lat: number;
  elevation: number;
  radiance: number;
}

export function radianceUnit(r: number, g: number, b: number): number {
  const n = (marbleLuma(r, g, b) - MARBLE_FLOOR) / (255 - MARBLE_FLOOR);
  return n > 0 ? Math.min(1, n) : 0;
}

/** Fill empty marble cells from nearby road light, and leave real radiance alone. */
export function mergePointRadiance(
  cells: ReliefCell[],
  points: { lng: number; lat: number; radiance: number }[],
  radiusM = 900,
): void {
  if (!points.length) return;
  for (const cell of cells) {
    if (cell.radiance >= 0.05) continue;
    let best = 0;
    for (const point of points) {
      const d = haversineM([cell.lng, cell.lat], [point.lng, point.lat]);
      if (d > radiusM) continue;
      const t = 1 - d / radiusM;
      best = Math.max(best, point.radiance * t * t);
    }
    if (best > cell.radiance) cell.radiance = best;
  }
}

export function valleySpill(cells: ReliefCell[], cols: number, rows: number, radiusM = SPILL_RADIUS_M): number[] {
  const seeds: number[] = [];
  for (let i = 0; i < cells.length; i++) {
    if (cells[i].radiance < TOWN_RADIANCE) continue;
    const c = i % cols;
    const r = Math.floor(i / cols);
    let peak = true;
    for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const nc = c + dc;
      const nr = r + dr;
      if (nc < 0 || nr < 0 || nc >= cols || nr >= rows) continue;
      if (cells[nr * cols + nc].radiance > cells[i].radiance + 0.02) {
        peak = false;
        break;
      }
    }
    if (peak) seeds.push(i);
  }
  const alphas = new Array<number>(cells.length).fill(0);
  if (!seeds.length) return alphas;
  for (let i = 0; i < cells.length; i++) {
    const cell = cells[i];
    if (cell.radiance >= 0.45) continue;
    let best = 0;
    for (const s of seeds) {
      const seed = cells[s];
      const d = haversineM([cell.lng, cell.lat], [seed.lng, seed.lat]);
      if (d > radiusM || d < 1) continue;
      if (cell.elevation > seed.elevation + RIDGE_ABOVE_M) continue;
      const slope = cell.elevation - seed.elevation;
      let elevFactor = 0.9;
      if (slope > SLOPE_BAND_M) {
        elevFactor = 1 - (slope - SLOPE_BAND_M) / (RIDGE_ABOVE_M - SLOPE_BAND_M);
      } else if (slope > 0) {
        elevFactor = 0.7;
      }
      const dist = 1 - d / radiusM;
      const alpha = 0.26 * dist * dist * Math.max(0, elevFactor) * Math.min(1, seed.radiance / 0.5);
      if (alpha > best) best = alpha;
    }
    alphas[i] = best;
  }
  return alphas;
}

/** Amber pixels. Zero alpha stays transparent so unlit ridges are not painted. */
export function paintSpill(alphas: number[], rgba: Uint8ClampedArray): void {
  for (let i = 0; i < alphas.length; i++) {
    const a = alphas[i];
    const o = i * 4;
    if (a < 0.015) {
      rgba[o] = 0;
      rgba[o + 1] = 0;
      rgba[o + 2] = 0;
      rgba[o + 3] = 0;
      continue;
    }
    rgba[o] = 0xf5;
    rgba[o + 1] = 0xb8;
    rgba[o + 2] = 0x58;
    rgba[o + 3] = Math.round(Math.min(0.28, a) * 255);
  }
}
