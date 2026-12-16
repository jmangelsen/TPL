/**
 * X-Ray Mode. Buried pieces are real public geometry only.
 * Overhead lines and anything at 69 kV or above never take the excavation tag.
 * Water mains and long-haul fiber are omitted: neither is published for Longmont.
 */

import { haversineM, type LngLat } from '../grid3d/geo';
import { PLANNING_NOTE, showsPlanningTag } from './labels';

export const XRAY_MODE_LABEL = 'X-Ray Mode';
/** Meters below the drawn surface. True meters, before exaggeration. */
export const XRAY_DEPTH_M = 4;
export const XRAY_DISCLAIMER = '811 — planning context only, not a locate.';
export { PLANNING_NOTE };

/** Cobalt dash. Not a voltage hue, not the road gray, not the water blue. */
export const XRAY_POWER_HEX = '#2456F0';
/** Copper dash. Browner than the 230 kV orange. */
export const XRAY_GAS_HEX = '#C4896A';
/** Plant ring. Surface equipment, not a buried main. */
export const XRAY_PLANT_HEX = '#E8A0BF';

export const XRAY_POWER_DASH_M = 16;
export const XRAY_POWER_GAP_M = 12;
export const XRAY_GAS_DASH_M = 42;
export const XRAY_GAS_GAP_M = 14;

export const XRAY_LEGEND: { label: string; color: string }[] = [
  { label: 'Buried electric', color: XRAY_POWER_HEX },
  { label: 'Gas transmission', color: XRAY_GAS_HEX },
  { label: 'Water & wastewater plants', color: XRAY_PLANT_HEX },
];

let enabled = false;
const listeners = new Set<() => void>();

export function xrayOn(): boolean {
  return enabled;
}

export function setXray(on: boolean): void {
  if (on === enabled) return;
  enabled = on;
  for (const listener of listeners) listener();
}

export function subscribeXray(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Dim a building fill while X-Ray is on. Off leaves the color alone, including the roof. */
export function xrayBuildingColor(color: [number, number, number, number]): [number, number, number, number] {
  if (!enabled) return color;
  return [color[0], color[1], color[2], Math.max(36, Math.round(color[3] * 0.38))];
}

export type BuriedWay = {
  power?: string | null;
  location?: string | null;
  voltage?: string | null;
  geom?: LngLat[];
};

/** Distribution buried cable only. A 115 kV or 230 kV cable stays overhead. */
export function isBuriedPower(way: BuriedWay): boolean {
  if (!way.geom || way.geom.length < 2) return false;
  return showsPlanningTag(way);
}

export type GasProps = { typepipe?: string | null };

/** Interstate and intrastate only. Gathering and blank types stay out. */
export function isGasTransmission(props: GasProps | null | undefined): boolean {
  const kind = (props?.typepipe || '').toLowerCase();
  if (!kind || kind.includes('gather')) return false;
  return kind.includes('interstate') || kind.includes('intrastate');
}

export function isWaterPlant(site: { man_made?: string | null }): boolean {
  return site.man_made === 'wastewater_plant' || site.man_made === 'water_works';
}

/** Longmont and Boulder County do not publish a water-main layer. */
export function waterMainsPublic(): boolean {
  return false;
}

/** No public long-haul fiber route in the Longmont sources. */
export function longHaulFiberPublic(): boolean {
  return false;
}

type Box = [number, number, number, number];

export function lineHitsBox(line: LngLat[], box: Box): boolean {
  const [west, south, east, north] = box;
  for (const [lng, lat] of line) {
    if (lng >= west && lng <= east && lat >= south && lat <= north) return true;
  }
  return false;
}

/**
 * Dashes along the published polyline. Points stay on the existing segments.
 * A gap is left out, not bridged into a new route.
 */
export function dashSegments(coords: LngLat[], dashM: number, gapM: number): LngLat[][] {
  if (coords.length < 2 || dashM <= 0) return [];
  const runs: LngLat[][] = [];
  let drawing = true;
  let left = dashM;
  let run: LngLat[] = [];
  const flush = () => {
    if (drawing && run.length >= 2) runs.push(run);
    run = [];
  };
  for (let i = 1; i < coords.length; i++) {
    const a = coords[i - 1];
    const b = coords[i];
    const dist = haversineM(a, b);
    if (dist < 0.5) continue;
    let traveled = 0;
    if (!run.length && drawing) run.push(a);
    while (traveled < dist - 0.01) {
      const step = Math.min(left, dist - traveled);
      traveled += step;
      const t = traveled / dist;
      const point: LngLat = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      if (drawing) run.push(point);
      left -= step;
      if (left > 0.4) continue;
      flush();
      drawing = !drawing;
      left = drawing ? dashM : gapM;
      if (drawing) run = [point];
    }
  }
  flush();
  return runs;
}

export function belowSurface(ground: number, exaggeration = 1): number {
  const scale = Number.isFinite(exaggeration) && exaggeration > 0 ? exaggeration : 1;
  return ground - XRAY_DEPTH_M * scale;
}
