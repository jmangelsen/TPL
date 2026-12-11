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

export function hifldFallbackLayers(lines: HifldPath[]): Layer[] {
  if (!lines.length) return [];
  const night = getLighting().preset === 'night' || getLighting().preset === 'dusk';
  const alpha = night ? 200 : 140;
  return [
    new PathLayer<HifldPath>({
      id: CORE_ID,
      data: lines,
      pickable: false,
      billboard: true,
      jointRounded: true,
      capRounded: true,
      widthUnits: 'pixels',
      widthMinPixels: 2,
      widthMaxPixels: 4,
      getPath: (row) => row.path,
      getColor: (row) => voltageRgba(row.voltageKv, alpha),
      getWidth: 2.6,
      updateTriggers: { getColor: getLighting().preset },
    }),
  ];
}
