/**
 * Deck paths for HIFLD where no tower span is seated.
 * These replace the draped vector-tile ribbons, which follow every DEM facet.
 */

import type { Layer } from '@deck.gl/core';
import { PathLayer } from '@deck.gl/layers';
import type { LngLat } from './geo';
import { smoothedFallback, type HifldPart } from './smoothLine';
import { voltageRgba } from './styleAdapter';
import { getLighting } from '../terrain/lighting';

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

const fallbackPath = (row: HifldPath) => row.path;
const fallbackColor = (row: HifldPath) => voltageRgba(row.voltageKv, 255);

export function hifldFallbackLayers(lines: HifldPath[]): Layer[] {
  if (!lines.length) return [];
  const night = getLighting().preset === 'night' || getLighting().preset === 'dusk';
  return [
    new PathLayer<HifldPath>({
      id: CORE_ID,
      data: lines,
      pickable: false,
      billboard: true,
      jointRounded: true,
      capRounded: true,
      widthUnits: 'meters',
      widthMaxPixels: 3,
      opacity: night ? 0.9 : 0.86,
      getPath: fallbackPath,
      getColor: fallbackColor,
      getWidth: 2.6, // meters; a pixel width arches at the horizon
      updateTriggers: { getColor: night ? 1 : 0 },
    }),
  ];
}
