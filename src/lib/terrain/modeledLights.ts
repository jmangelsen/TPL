/**
 * Yard floods, stack beacons, and entrance glow for modeled plants and campuses.
 * Generic OSM masses stay dark. These points join the street-lamp layer and its cap.
 */

import { MODEL_NATIVE_HEIGHT, type ModelKind } from '../grid3d/gltf';
import { groundMeters, type NightPoint } from './nightPoints';

const FLOOD_EVERY_M = 52;
const FLOOD_CAP = 16;

const BUILDINGS = new Set<ModelKind>(['hall', 'boiler', 'gas-hall', 'switch', 'battery']);
const STACKS = new Set<ModelKind>(['stack', 'stack-marked']);

function flood(lng: number, lat: number): NightPoint {
  return {
    lng,
    lat,
    core: [255, 226, 186, 188],
    halo: [255, 176, 96, 52],
    corePx: 2.1,
    haloPx: 8.5,
    priority: 1,
    minZoom: 13,
    fixed: true,
  };
}

function beacon(lng: number, lat: number, liftM: number): NightPoint {
  return {
    lng,
    lat,
    core: [255, 42, 32, 235],
    halo: [220, 24, 18, 78],
    corePx: 2.3,
    haloPx: 6.5,
    priority: 0,
    minZoom: 12,
    fixed: true,
    liftM,
  };
}

function windowGlow(lng: number, lat: number): NightPoint {
  return {
    lng,
    lat,
    core: [255, 198, 142, 128],
    halo: [255, 154, 86, 32],
    corePx: 1.35,
    haloPx: 4.2,
    priority: 2,
    minZoom: 14,
    fixed: true,
  };
}

function centroid(ring: readonly (readonly number[])[]): [number, number] | null {
  if (ring.length < 3) return null;
  const last = ring.length - 1;
  const end = ring[0][0] === ring[last][0] && ring[0][1] === ring[last][1] ? last : ring.length;
  if (end < 3) return null;
  let x = 0;
  let y = 0;
  for (let i = 0; i < end; i++) {
    x += ring[i][0];
    y += ring[i][1];
  }
  return [x / end, y / end];
}

/** Points just inside a footprint, so the yard is lit and the public street is not. */
export function yardPoints(ring: readonly (readonly number[])[], everyM = FLOOD_EVERY_M, cap = FLOOD_CAP): [number, number][] {
  if (ring.length < 4) return [];
  const center = centroid(ring);
  if (!center) return [];
  const out: [number, number][] = [];
  let walked = everyM * 0.45;
  for (let i = 1; i < ring.length && out.length < cap; i++) {
    const a = ring[i - 1];
    const b = ring[i];
    const len = groundMeters(a[0], a[1], b[0], b[1]);
    if (!(len > 1)) continue;
    while (walked <= len && out.length < cap) {
      const t = walked / len;
      const lng = a[0] + (b[0] - a[0]) * t;
      const lat = a[1] + (b[1] - a[1]) * t;
      out.push([center[0] + (lng - center[0]) * 0.76, center[1] + (lat - center[1]) * 0.76]);
      walked += everyM;
    }
    walked -= len;
  }
  return out;
}

export function plantSiteLights(
  structures: { lng: number; lat: number; model: ModelKind; scaleZ: number }[],
  rings: readonly (readonly (readonly number[])[])[],
): NightPoint[] {
  const out: NightPoint[] = [];
  for (const ring of rings) {
    for (const [lng, lat] of yardPoints(ring)) out.push(flood(lng, lat));
  }
  for (const row of structures) {
    if (STACKS.has(row.model)) {
      const native = MODEL_NATIVE_HEIGHT[row.model] || 80;
      out.push(beacon(row.lng, row.lat, Math.max(18, row.scaleZ * native)));
    } else if (BUILDINGS.has(row.model)) {
      out.push(windowGlow(row.lng, row.lat));
    }
  }
  return out;
}

export function campusSiteLights(
  campuses: { buildings: { ring: readonly (readonly number[])[]; areaM2?: number }[]; outline: { ring: readonly (readonly number[])[] } | null }[],
): NightPoint[] {
  const out: NightPoint[] = [];
  for (const campus of campuses) {
    const ring = campus.outline?.ring?.length ? campus.outline.ring : campus.buildings[0]?.ring;
    if (ring) {
      for (const [lng, lat] of yardPoints(ring, 60, 14)) out.push(flood(lng, lat));
    }
    const halls = campus.buildings.slice().sort((a, b) => (b.areaM2 ?? 0) - (a.areaM2 ?? 0)).slice(0, 8);
    for (const building of halls) {
      const center = centroid(building.ring);
      if (center) out.push(windowGlow(center[0], center[1]));
    }
  }
  return out;
}
