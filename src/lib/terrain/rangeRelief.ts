/**
 * Hypsometric tint on the real Terrarium DEM.
 * Plains stay clear so the Analysis basemap remains the ground.
 * Foothills, forest, alpine, and snow read as elevation, not as a second basemap.
 * Mesh exaggeration is untouched: this layer only colors the DEM.
 */

import type { Map } from 'maplibre-gl';
import { ensureReliefSource, RELIEF_SOURCE_ID } from './dem';
import { HILLSHADE_LAYER_ID } from './hillshade';

export const HYPSO_LAYER_ID = 'tpl-hypsometry';

/**
 * Meters, from the Terrarium bytes. A decoded z12 tile reads Longmont at
 * 1,517 m, the ground 15 km west at 1,816 m, and Longs Peak at 4,328 m.
 * Plains stay clear. Grassland and hogbacks are tan, the montane slope stays
 * dark green through 3,300 m, rock holds 3,350–3,700 m, and snow starts only
 * above about 3,900 m so a winter crest is not a plaster blanket.
 */
export const HYPSO_STOPS: readonly [number, string][] = [
  [1200, 'rgba(0, 0, 0, 0)'],
  [1600, 'rgba(0, 0, 0, 0)'],
  [1720, 'rgba(176, 154, 112, 0.62)'],
  [1900, 'rgba(124, 118, 70, 0.82)'],
  [2100, 'rgba(42, 74, 40, 0.9)'],
  [2700, 'rgba(34, 68, 38, 0.92)'],
  [3300, 'rgba(48, 74, 46, 0.9)'],
  [3450, 'rgba(118, 108, 94, 0.9)'],
  [3700, 'rgba(132, 122, 110, 0.92)'],
  [3950, 'rgba(228, 230, 228, 0.84)'],
  [4400, 'rgba(246, 248, 246, 0.92)'],
  // Voids and a blown-out DEM pixel decode far above any Front Range summit.
  // Leaving them on the snow stop paints a white block along the horizon.
  [5200, 'rgba(0, 0, 0, 0)'],
];

export function hypsometricExpression(): unknown[] {
  const expr: unknown[] = ['interpolate', ['linear'], ['elevation']];
  for (const [stop, color] of HYPSO_STOPS) expr.push(stop, color);
  return expr;
}

/** Insert above land fills and below roads, water, and the ridge hillshade. */
function beforeLand(map: Map): string | undefined {
  for (const layer of map.getStyle()?.layers ?? []) {
    if (layer.id === HYPSO_LAYER_ID || layer.id === HILLSHADE_LAYER_ID) continue;
    if (layer.type === 'background') continue;
    if (layer.type === 'fill' && /landcover|landuse|^land$|park|wood|residential|grass|farmland/.test(layer.id)) continue;
    return layer.id;
  }
  return undefined;
}

export function syncRangeRelief(map: Map): void {
  if (!ensureReliefSource(map)) return;
  if (!map.getSource(RELIEF_SOURCE_ID)) return;
  const before = beforeLand(map);
  const existing = map.getLayer(HYPSO_LAYER_ID) as { source?: string } | undefined;
  if (existing && existing.source !== RELIEF_SOURCE_ID) {
    try { map.removeLayer(HYPSO_LAYER_ID); } catch { /* style settling */ }
  }
  if (!map.getLayer(HYPSO_LAYER_ID)) {
    try {
      map.addLayer({
        id: HYPSO_LAYER_ID,
        type: 'color-relief',
        source: RELIEF_SOURCE_ID,
        paint: {
          'color-relief-opacity': 1,
          'color-relief-color': hypsometricExpression() as never,
        },
      }, before);
    } catch (err) {
      console.warn('[terrain] hypsometry skipped', err);
      return;
    }
  }
  const shade = map.getLayer(HILLSHADE_LAYER_ID) ? HILLSHADE_LAYER_ID : before;
  if (shade && map.getLayer(HYPSO_LAYER_ID)) {
    try { map.moveLayer(HYPSO_LAYER_ID, shade); } catch { /* style settling */ }
  }
}

export function clearRangeRelief(map: Map): void {
  if (map.getLayer(HYPSO_LAYER_ID)) {
    try { map.removeLayer(HYPSO_LAYER_ID); } catch { /* already gone */ }
  }
}
