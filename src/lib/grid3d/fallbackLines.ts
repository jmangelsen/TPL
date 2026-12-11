/**
 * Deck paths for HIFLD where no tower span is seated.
 * These replace the draped vector-tile ribbons, which follow every DEM facet.
 */

import type { Layer } from '@deck.gl/core';
import { PathLayer } from '@deck.gl/layers';
import type { LngLat } from './geo';
import { smoothedFallback, type HifldPart } from './smoothLine';
import { voltageRgba } from './styleAdapter';

const GLOW_ID = 'tpl-grid3d-hifld-glow';
const CORE_ID = 'tpl-grid3d-hifld';

export type HifldPath = { path: [number, number, number][]; voltageKv: number | null };

export function hifldFallbackPaths(
  lines: HifldPart[],
  covered: LngLat[][],
  terrain: (lng: number, lat: number) => number | null,
  exaggeration: number,
): HifldPath[] {
  return smoothedFallback(lines, covered, terrain, exaggeration);
}

function pathOf(row: HifldPath): [number, number, number][] {
  return row.path;
}

export function hifldFallbackLayers(lines: HifldPath[]): Layer[] {
  if (!lines.length) return [];
  const lat = lines[0]?.path[0]?.[1] ?? 39;
  // Meters, then a pixel cap. A pixel floor kept the horizon end as wide as
  // the near end and the rounded joints reared up into arches.
  const widthScale = Math.cos((lat * Math.PI) / 180);
  return [
    new PathLayer<HifldPath>({
      id: GLOW_ID,
      data: lines,
      pickable: false,
      billboard: true,
      jointRounded: false,
      capRounded: false,
      widthUnits: 'meters',
      widthScale,
      widthMinPixels: 0.4,
      widthMaxPixels: 2.8,
      getPath: pathOf,
      getColor: (row) => voltageRgba(row.voltageKv, 70),
      getWidth: 28,
    }),
    new PathLayer<HifldPath>({
      id: CORE_ID,
      data: lines,
      pickable: false,
      billboard: true,
      jointRounded: false,
      capRounded: false,
      widthUnits: 'meters',
      widthScale,
      widthMinPixels: 0.9,
      widthMaxPixels: 1.8,
      getPath: pathOf,
      getColor: (row) => voltageRgba(row.voltageKv, 230),
      getWidth: 16,
    }),
  ];
}
