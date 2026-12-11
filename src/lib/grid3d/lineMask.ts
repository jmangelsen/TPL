/**
 * HIFLD segments that already have a tower span are left out of the draped
 * centerline, so the catenary is not drawn on top of a second ribbon.
 */

import type { Map as MapLibreMap } from 'maplibre-gl';
import type { LngLat } from './geo';
import { voltageHex } from './styleAdapter';

const FALLBACK_SOURCE = 'tpl-grid3d-fallback-lines';
const FALLBACK_LAYER = 'tpl-grid3d-fallback-lines';

const CELL_M = 0.04;

export function uncoveredLines(lines: LngLat[][], spans: LngLat[][], matchM = 140): LngLat[][] {
  const index = spanIndex(spans);
  const out: LngLat[][] = [];
  for (const line of lines) {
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

/** Hide the doubled centerline by drawing only the HIFLD pieces with no tower span. */
export function syncFallbackLines(map: MapLibreMap, spans: LngLat[][], active: boolean): void {
  if (!active || !map.getSource('tpl-power-tiles')) {
    if (map.getLayer(FALLBACK_LAYER)) map.removeLayer(FALLBACK_LAYER);
    if (map.getSource(FALLBACK_SOURCE)) map.removeSource(FALLBACK_SOURCE);
    return;
  }
  const raw = map.querySourceFeatures('tpl-power-tiles', { sourceLayer: 'transmission' });
  const features: { type: 'Feature'; properties: { color: string }; geometry: { type: 'LineString'; coordinates: LngLat[] } }[] = [];
  for (const feature of raw) {
    const geom = feature.geometry;
    if (!geom) continue;
    const parts = geom.type === 'LineString'
      ? [geom.coordinates as number[][]]
      : geom.type === 'MultiLineString'
        ? geom.coordinates as number[][][]
        : [];
    const color = voltageHex(Number(feature.properties?.VOLTAGE) || null);
    for (const part of parts) {
      const line = part.map((pair) => [pair[0], pair[1]] as LngLat);
      if (line.length < 2) continue;
      for (const piece of uncoveredLines([line], spans)) {
      features.push({
        type: 'Feature',
        properties: { color },
        geometry: { type: 'LineString', coordinates: piece },
      });
    }
    }
  }
  const data = { type: 'FeatureCollection' as const, features };
  const source = map.getSource(FALLBACK_SOURCE) as { setData?: (d: typeof data) => void } | undefined;
  if (source?.setData) source.setData(data);
  else if (!map.getSource(FALLBACK_SOURCE)) map.addSource(FALLBACK_SOURCE, { type: 'geojson', data });
  if (!map.getLayer(FALLBACK_LAYER)) {
    map.addLayer({
      id: FALLBACK_LAYER,
      type: 'line',
      source: FALLBACK_SOURCE,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': ['get', 'color'],
        'line-width': 1.6,
        'line-opacity': 0.8,
      },
    });
  }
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
