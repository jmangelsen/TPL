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

export function hifldFallbackLayers(lines: HifldPath[]): Layer[] {
  if (!lines.length) return [];
  return [
    new PathLayer<HifldPath>({
      id: GLOW_ID,
      data: lines,
      pickable: false,
      billboard: true,
      jointRounded: true,
      capRounded: true,
      widthUnits: 'pixels',
      widthMinPixels: 2.2,
      widthMaxPixels: 7,
      getPath: (row) => row.path,
      getColor: (row) => voltageRgba(row.voltageKv, 70),
      getWidth: 4.2,
    }),
    new PathLayer<HifldPath>({
      id: CORE_ID,
      data: lines,
      pickable: false,
      billboard: true,
      jointRounded: true,
      capRounded: true,
      widthUnits: 'pixels',
      widthMinPixels: 1.2,
      widthMaxPixels: 3.4,
      getPath: (row) => row.path,
      getColor: (row) => voltageRgba(row.voltageKv, 230),
      getWidth: 1.8,
    }),
  ];
}
