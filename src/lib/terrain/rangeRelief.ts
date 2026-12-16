/**
 * Hypsometric tint on the real Terrarium DEM.
 * Plains stay clear so the Analysis basemap remains the ground.
 * Foothills, forest, alpine, and snow read as elevation, not as a second basemap.
 * Mesh exaggeration is untouched: this layer only colors the DEM.
 */

import type { Map } from 'maplibre-gl';
import { ensureTerrainSource, TERRAIN_SOURCE_ID } from './dem';
import { HILLSHADE_LAYER_ID } from './hillshade';

export const HYPSO_LAYER_ID = 'tpl-hypsometry';

/**
 * Meters to color. Alpha is 0 through the high plains (Longmont is about
 * 1,520 m) and climbs through the Front Range. Snow starts at treeline.
 */
export const HYPSO_STOPS: readonly [number, string][] = [
  [1200, 'rgba(0, 0, 0, 0)'],
  [1650, 'rgba(0, 0, 0, 0)'],
  [1780, 'rgba(138, 126, 102, 0.34)'],
  [2100, 'rgba(86, 104, 74, 0.55)'],
  [2600, 'rgba(118, 108, 92, 0.62)'],
  [3100, 'rgba(154, 146, 134, 0.7)'],
  [3500, 'rgba(214, 216, 214, 0.82)'],
  [4400, 'rgba(246, 247, 248, 0.92)'],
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
  if (!ensureTerrainSource(map)) return;
  if (!map.getSource(TERRAIN_SOURCE_ID)) return;
  const before = beforeLand(map);
  if (!map.getLayer(HYPSO_LAYER_ID)) {
    try {
      map.addLayer({
        id: HYPSO_LAYER_ID,
        type: 'color-relief',
        source: TERRAIN_SOURCE_ID,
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
