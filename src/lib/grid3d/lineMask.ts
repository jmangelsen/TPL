/**
 * HIFLD segments that already have a tower span are left out of the draped
 * centerline, so the catenary is not drawn on top of a second ribbon.
 */

import type { Map as MapLibreMap } from 'maplibre-gl';
import type { LngLat } from './geo';
const FALLBACK_SOURCE = 'tpl-grid3d-fallback-lines';
const FALLBACK_LAYER = 'tpl-grid3d-fallback-lines';

const CELL_M = 0.04;

export function uncoveredLines(lines: LngLat[][], spans: LngLat[][], matchM = 140): LngLat[][] {
  const index = spanIndex(spans);
  const out: LngLat[][] = [];
  for (const line of lines.map((row) => densifyLine(row))) {
    let run: LngLat[] = [];
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1];
      const b = line[i];
      const mid: LngLat = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      if (index.near(mid, matchM)) {
        if (run.length >= 2) out.push(run);
        run = [];
        continue;
      }
      if (!run.length) run.push(a);
      run.push(b);
    }
    if (run.length >= 2) out.push(run);
  }
  return out;
}

/**
 * Drop the old draped HIFLD ribbon. The deck chord in fallbackLines.ts draws
 * the uncovered pieces, so this layer must not come back and follow the mesh.
 */
export function syncFallbackLines(map: MapLibreMap, _spans: LngLat[][], _active: boolean): void {
  if (map.getLayer(FALLBACK_LAYER)) map.removeLayer(FALLBACK_LAYER);
  if (map.getSource(FALLBACK_SOURCE)) map.removeSource(FALLBACK_SOURCE);
}

function spanIndex(spans: LngLat[][]) {
  const cells = new Map<string, [LngLat, LngLat][]>();
  const add = (a: LngLat, b: LngLat) => {
    for (const key of [cell(a), cell(b), cell([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2])]) {
      const list = cells.get(key) || [];
      list.push([a, b]);
      cells.set(key, list);
    }
  };
  for (const span of spans) {
    for (let i = 1; i < span.length; i++) add(span[i - 1], span[i]);
  }
  return {
    near(point: LngLat, matchM: number) {
      const [cx, cy] = cell(point).split(':').map(Number);
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          const list = cells.get(`${cx + dx}:${cy + dy}`);
          if (!list) continue;
          for (const [a, b] of list) {
            if (pointSegmentM(point, a, b) <= matchM) return true;
          }
        }
      }
      return false;
    },
  };
}

/** A long HIFLD chord is tested in pieces, so a tower span hides only the part it covers. */
function densifyLine(line: LngLat[], maxM = 220): LngLat[] {
  if (line.length < 2) return line;
  const out: LngLat[] = [[line[0][0], line[0][1]]];
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1];
    const b = line[i];
    const lat = ((a[1] + b[1]) / 2) * Math.PI / 180;
    const distance = Math.hypot((b[0] - a[0]) * 111320 * Math.cos(lat), (b[1] - a[1]) * 110540);
    const steps = Math.max(1, Math.min(40, Math.ceil(distance / maxM)));
    for (let step = 1; step <= steps; step++) {
      const t = step / steps;
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  }
  return out;
}

function cell(point: LngLat): string {
  return `${Math.floor(point[0] / CELL_M)}:${Math.floor(point[1] / CELL_M)}`;
}

function pointSegmentM(point: LngLat, a: LngLat, b: LngLat): number {
  const lat = point[1] * Math.PI / 180;
  const kx = 111320 * Math.cos(lat);
  const ky = 110540;
  const ax = (a[0] - point[0]) * kx;
  const ay = (a[1] - point[1]) * ky;
  const bx = (b[0] - point[0]) * kx;
  const by = (b[1] - point[1]) * ky;
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2));
  return Math.hypot(ax + dx * t, ay + dy * t);
}
