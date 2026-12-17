/**
 * X-Ray geometry for the Cesium scene.
 * Buried items carry the planning note. Overhead and >=69 kV lines do not.
 * Water mains need a published source and date; otherwise they are dropped.
 */

import type { LngLat } from '../grid3d/geo';
import { PLANNING_NOTE } from '../map/labels';
import {
  XRAY_DEPTH_M,
  XRAY_GAS_DASH_M,
  XRAY_GAS_GAP_M,
  XRAY_POWER_DASH_M,
  XRAY_POWER_GAP_M,
  dashSegments,
  isBuriedPower,
  isGasTransmission,
  isWaterPlant,
} from '../map/xray';

export type XrayWay = {
  power?: string | null;
  location?: string | null;
  voltage?: string | null;
  geom: LngLat[];
};

export type XrayGas = { typepipe?: string | null; geom: LngLat[] };

export type XrayUtility = { man_made?: string | null; name?: string | null; geom: LngLat[] };

export type XrayMain = { source?: string | null; date?: string | null; geom: LngLat[] };

export type XrayDraw = {
  power: LngLat[][];
  gas: LngLat[][];
  plants: LngLat[][];
  water: LngLat[][];
  notes: { lng: number; lat: number; text: string }[];
  depthM: number;
};

/** Official city water mains only. A row without a source and a date is not drawn. */
export function acceptedWaterMains(rows: XrayMain[]): XrayMain[] {
  return rows.filter((row) => {
    const source = (row.source || '').trim();
    const date = (row.date || '').trim();
    return source.length > 0 && date.length > 0 && row.geom.length >= 2;
  });
}

export function buildXrayGeometry(input: {
  powerWays: XrayWay[];
  gas: XrayGas[];
  utilities: XrayUtility[];
  waterMains: XrayMain[];
}): XrayDraw {
  const power: LngLat[][] = [];
  const gas: LngLat[][] = [];
  const plants: LngLat[][] = [];
  const notes: XrayDraw['notes'] = [];
  for (const way of input.powerWays) {
    if (!isBuriedPower(way)) continue;
    let labeled = false;
    for (const piece of dashSegments(way.geom, XRAY_POWER_DASH_M, XRAY_POWER_GAP_M)) {
      if (piece.length < 2) continue;
      power.push(piece);
      if (!labeled) {
        labeled = true;
        notes.push({ lng: piece[0][0], lat: piece[0][1], text: PLANNING_NOTE });
      }
    }
  }
  for (const line of input.gas) {
    if (!isGasTransmission(line) || line.geom.length < 2) continue;
    let labeled = false;
    for (const piece of dashSegments(line.geom, XRAY_GAS_DASH_M, XRAY_GAS_GAP_M)) {
      if (piece.length < 2) continue;
      gas.push(piece);
      if (!labeled) {
        labeled = true;
        notes.push({ lng: piece[0][0], lat: piece[0][1], text: PLANNING_NOTE });
      }
    }
  }
  for (const site of input.utilities) {
    if (!isWaterPlant(site) || site.geom.length < 3) continue;
    plants.push(site.geom);
  }
  const water = acceptedWaterMains(input.waterMains).map((row) => row.geom);
  return { power, gas, plants, water, notes, depthM: XRAY_DEPTH_M };
}
