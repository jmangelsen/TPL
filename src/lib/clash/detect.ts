/**
 * Pure clash detectors. The state runner supplies rendered floors, catenaries,
 * and volumes. These functions only decide whether that geometry conflicts.
 */

import { haversineM, type LngLat } from '../grid3d/geo';
import { ringSamples, type TerrainFn } from '../seating';
import { clashDeepLink } from '../map/cameraLink';
import { severityFor } from './config';
import {
  intersectionAreaM2,
  lineNearRing,
  openRing,
  pointSegmentM,
  ringBBox,
  segmentHitsRing,
} from './geometry';
import { pointInRing } from '../seating';
import type { Clash, ClashThresholds, ClashType } from './types';

export type Volume = {
  id: string;
  kind: string;
  ring: LngLat[];
  /** Absolute elevation of the floor, meters. */
  floorZ: number;
  /** Absolute elevation of the roof, meters. */
  roofZ: number;
  /** Substation yards are where a line is allowed to terminate. */
  substation?: boolean;
};

function clash(
  type: ClashType,
  magnitudeM: number,
  lat: number,
  lon: number,
  assetIds: string[],
  state: string,
  detail: string,
  cfg: ClashThresholds,
): Clash {
  return {
    type,
    severity: severityFor(type, magnitudeM, cfg),
    lat,
    lon,
    assetIds,
    magnitudeM: round(magnitudeM),
    state,
    detail,
    link: clashDeepLink(lon, lat),
  };
}

function round(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Terrain above the rendered floor is a cut. Floor or skirt bottom above the
 * terrain is a gap. Samples are independent of the ones that chose the pad.
 */
export function terrainClashes(opts: {
  id: string;
  kind: string;
  ring: LngLat[];
  floorZ: number;
  skirtBottom: number;
  terrain: TerrainFn;
  state: string;
  cfg: ClashThresholds;
}): Clash[] {
  const pts = ringSamples(opts.ring, 8, 4);
  let cut = 0;
  let gap = 0;
  let cutAt: LngLat | null = null;
  let gapAt: LngLat | null = null;
  let hits = 0;
  for (const [lng, lat] of pts) {
    const z = opts.terrain(lng, lat);
    if (z == null || !Number.isFinite(z)) continue;
    hits += 1;
    const above = z - opts.floorZ;
    if (above > cut) {
      cut = above;
      cutAt = [lng, lat];
    }
    const float = opts.skirtBottom - z;
    if (float > gap) {
      gap = float;
      gapAt = [lng, lat];
    }
  }
  if (!hits) return [];
  const out: Clash[] = [];
  if (cut > opts.cfg.terrainCutM && cutAt) {
    out.push(clash('terrain-cut', cut, cutAt[1], cutAt[0], [opts.id], opts.state, `${opts.kind} floor is ${round(cut)} m below terrain`, opts.cfg));
  }
  if (gap > opts.cfg.terrainGapM && gapAt) {
    out.push(clash('terrain-gap', gap, gapAt[1], gapAt[0], [opts.id], opts.state, `${opts.kind} skirt stops ${round(gap)} m above terrain`, opts.cfg));
  }
  return out;
}

export type WireSample = { lng: number; lat: number; z: number; ground: number };

/** Clearance of a rendered conductor against the terrain under it. */
export function clearanceClashes(opts: {
  id: string;
  samples: WireSample[];
  state: string;
  cfg: ClashThresholds;
  kind?: string;
}): Clash[] {
  let worstClear = Infinity;
  let worstAt: WireSample | null = null;
  let below = 0;
  let belowAt: WireSample | null = null;
  for (const sample of opts.samples) {
    const clearance = sample.z - sample.ground;
    if (clearance < worstClear) {
      worstClear = clearance;
      worstAt = sample;
    }
    if (clearance < -0.05 && -clearance > below) {
      below = -clearance;
      belowAt = sample;
    }
  }
  const out: Clash[] = [];
  const kind = opts.kind || 'conductor';
  if (belowAt && below > 0.05) {
    out.push(clash('line-below-terrain', below, belowAt.lat, belowAt.lng, [opts.id], opts.state, `${kind} is ${round(below)} m below terrain`, opts.cfg));
  }
  if (worstAt && worstClear >= 0 && worstClear < opts.cfg.conductorClearanceM) {
    const short = opts.cfg.conductorClearanceM - worstClear;
    if (short > 0.05) {
      out.push(clash(
        'line-clearance',
        short,
        worstAt.lat,
        worstAt.lng,
        [opts.id],
        opts.state,
        `${kind} clearance ${round(Math.max(0, worstClear))} m is under ${opts.cfg.conductorClearanceM} m`,
        opts.cfg,
      ));
    }
  }
  return out;
}

/**
 * A conductor sample inside a footprint volume. A span that only ends inside
 * a substation yard is the tap, not a clash.
 */
export function lineVolumeClashes(opts: {
  id: string;
  samples: WireSample[];
  volumes: Volume[];
  state: string;
  cfg: ClashThresholds;
  kind?: string;
}): Clash[] {
  const out: Clash[] = [];
  const kind = opts.kind || 'conductor';
  const path = opts.samples.map((s) => [s.lng, s.lat] as LngLat);
  if (path.length < 2) return out;
  for (const volume of opts.volumes) {
    const box = ringBBox(volume.ring);
    let touches = false;
    for (const sample of opts.samples) {
      if (sample.lng < box.west || sample.lng > box.east || sample.lat < box.south || sample.lat > box.north) continue;
      touches = true;
      break;
    }
    if (!touches) {
      for (let i = 1; i < path.length; i++) {
        if (segmentHitsRing(path[i - 1], path[i], volume.ring)) {
          touches = true;
          break;
        }
      }
    }
    if (!touches) continue;
    let inside = 0;
    let at: WireSample | null = null;
    let endsInside = 0;
    const ends = [opts.samples[0], opts.samples[opts.samples.length - 1]];
    for (const end of ends) {
      if (pointInRing(end.lng, end.lat, volume.ring)) endsInside += 1;
    }
    for (let i = 0; i < opts.samples.length; i++) {
      const sample = opts.samples[i];
      const prev = path[Math.max(0, i - 1)];
      const next = path[Math.min(path.length - 1, i + 1)];
      const hit = pointInRing(sample.lng, sample.lat, volume.ring) || segmentHitsRing(prev, next, volume.ring);
      if (!hit) continue;
      if (sample.z >= volume.floorZ - 0.5 && sample.z <= volume.roofZ + 0.5) {
        const depth = Math.min(sample.z - volume.floorZ, volume.roofZ - sample.z);
        if (depth > inside) {
          inside = Math.max(depth, 0.5);
          at = sample;
        }
      }
    }
    if (!at) continue;
    if (volume.substation && endsInside > 0 && inside < 8) continue;
    out.push(clash(
      'line-structure',
      Math.max(inside, 0.5),
      at.lat,
      at.lng,
      [opts.id, volume.id],
      opts.state,
      `${kind} passes through ${volume.kind} ${volume.id}`,
      opts.cfg,
    ));
  }
  return out;
}

export function towerFootprintClash(opts: {
  id: string;
  lng: number;
  lat: number;
  volumes: Volume[];
  state: string;
  cfg: ClashThresholds;
}): Clash | null {
  for (const volume of opts.volumes) {
    if (volume.substation) continue;
    if (!pointInRing(opts.lng, opts.lat, volume.ring)) continue;
    const height = Math.max(1, volume.roofZ - volume.floorZ);
    return clash('tower-in-footprint', height, opts.lat, opts.lng, [opts.id, volume.id], opts.state, `tower sits inside ${volume.kind} ${volume.id}`, opts.cfg);
  }
  return null;
}

export function towerWaterClash(opts: {
  id: string;
  lng: number;
  lat: number;
  water: LngLat[][];
  rivers: LngLat[][];
  riverM: number;
  state: string;
  cfg: ClashThresholds;
}): Clash | null {
  for (const ring of opts.water) {
    if (pointInRing(opts.lng, opts.lat, ring)) {
      return clash('tower-on-water', 1, opts.lat, opts.lng, [opts.id], opts.state, 'tower is inside a lake polygon', opts.cfg);
    }
  }
  const point: LngLat = [opts.lng, opts.lat];
  for (const line of opts.rivers) {
    for (let i = 1; i < line.length; i++) {
      const d = pointSegmentM(point, line[i - 1], line[i]);
      if (d <= opts.riverM) {
        return clash('tower-on-water', opts.riverM - d + 0.1, opts.lat, opts.lng, [opts.id], opts.state, `tower is ${round(d)} m from a river`, opts.cfg);
      }
    }
  }
  return null;
}

export function towerOverlapClash(opts: {
  a: { id: string; lng: number; lat: number };
  b: { id: string; lng: number; lat: number };
  state: string;
  cfg: ClashThresholds;
}): Clash | null {
  const d = haversineM([opts.a.lng, opts.a.lat], [opts.b.lng, opts.b.lat]);
  if (d >= opts.cfg.towerOverlapM) return null;
  const midLat = (opts.a.lat + opts.b.lat) / 2;
  const midLng = (opts.a.lng + opts.b.lng) / 2;
  return clash('tower-overlap', opts.cfg.towerOverlapM - d, midLat, midLng, [opts.a.id, opts.b.id], opts.state, `towers are ${round(d)} m apart`, opts.cfg);
}

export function assetOverlapClash(opts: {
  id: string;
  kind: 'turbine' | 'solar';
  ring: LngLat[];
  buildings: { id: string; ring: LngLat[] }[];
  roads: { id: string; path: LngLat[] }[];
  state: string;
  cfg: ClashThresholds;
}): Clash[] {
  const out: Clash[] = [];
  const center = opts.ring[0];
  for (const building of opts.buildings) {
    const near = ringsOverlap(opts.ring, building.ring, opts.kind === 'turbine' ? opts.cfg.turbineBuildingM : 0);
    const hit = near.hit;
    if (!hit) continue;
    const type = opts.kind === 'turbine' ? 'turbine-building' : 'solar-building';
    const magnitude = opts.kind === 'turbine' ? Math.max(0.5, opts.cfg.turbineBuildingM - near.meters) : Math.max(1, intersectionAreaM2(opts.ring, building.ring));
    out.push(clash(type, magnitude, near.at[1] || center[1], near.at[0] || center[0], [opts.id, building.id], opts.state, `${opts.kind} overlaps building ${building.id}`, opts.cfg));
  }
  for (const road of opts.roads) {
    const near = lineNearRing(road.path, opts.ring, opts.cfg.assetNearRoadM);
    if (!near.hit) continue;
    const type = opts.kind === 'turbine' ? 'turbine-road' : 'solar-road';
    out.push(clash(type, Math.max(0.5, opts.cfg.assetNearRoadM - near.meters), near.at[1], near.at[0], [opts.id, road.id], opts.state, `${opts.kind} is ${round(near.meters)} m from road ${road.id}`, opts.cfg));
  }
  return out;
}

function ringsOverlap(a: LngLat[], b: LngLat[], withinM: number): { hit: boolean; meters: number; at: LngLat } {
  const near = lineNearRing(a, b, withinM);
  if (near.meters === 0 && near.hit) return near;
  const contained = a.some((point) => pointInRing(point[0], point[1], b)) || b.some((point) => pointInRing(point[0], point[1], a));
  if (contained) return { hit: true, meters: 0, at: near.at };
  return near;
}

export function structureOverlapClash(opts: {
  a: { id: string; ring: LngLat[]; lat: number; lon: number };
  b: { id: string; ring: LngLat[] };
  state: string;
  cfg: ClashThresholds;
}): Clash | null {
  const area = intersectionAreaM2(opts.a.ring, opts.b.ring);
  if (area < opts.cfg.structureOverlapM2) return null;
  return clash('structure-overlap', area, opts.a.lat, opts.a.lon, [opts.a.id, opts.b.id], opts.state, `footprints overlap by ${round(area)} m²`, opts.cfg);
}

/**
 * Plan-view crossing of a footprint. HIFLD centerlines have no wire height, so
 * this flags the corridor through the footprint. A line that only ends in a
 * substation yard is the tap.
 */
export function planCrossClashes(opts: {
  id: string;
  path: LngLat[];
  volumes: Volume[];
  state: string;
  cfg: ClashThresholds;
}): Clash[] {
  const out: Clash[] = [];
  if (opts.path.length < 2) return out;
  const ends = [opts.path[0], opts.path[opts.path.length - 1]];
  for (const volume of opts.volumes) {
    let hits = false;
    for (let i = 1; i < opts.path.length; i++) {
      if (segmentHitsRing(opts.path[i - 1], opts.path[i], volume.ring)) {
        hits = true;
        break;
      }
    }
    if (!hits) continue;
    const endsInside = ends.filter((end) => pointInRing(end[0], end[1], volume.ring)).length;
    if (volume.substation && endsInside > 0) continue;
    const mid = opts.path[Math.floor(opts.path.length / 2)];
    out.push(clash(
      'line-structure',
      Math.max(1, Math.min(12, volume.roofZ - volume.floorZ)),
      mid[1],
      mid[0],
      [opts.id, volume.id],
      opts.state,
      `HIFLD centerline crosses ${volume.kind} ${volume.id}`,
      opts.cfg,
    ));
  }
  return out;
}

/** Phase-shifted samples under a ring, for callers that already know the pad. */
export function sampleRing(ring: LngLat[], terrain: TerrainFn): { lng: number; lat: number; z: number }[] {
  const out: { lng: number; lat: number; z: number }[] = [];
  for (const [lng, lat] of ringSamples(ring, 8, 4)) {
    const z = terrain(lng, lat);
    if (z == null || !Number.isFinite(z)) continue;
    out.push({ lng, lat, z });
  }
  return out;
}

export function centroid(ring: LngLat[]): LngLat {
  const pts = openRing(ring);
  let x = 0;
  let y = 0;
  for (const p of pts) {
    x += p[0];
    y += p[1];
  }
  return [x / Math.max(1, pts.length), y / Math.max(1, pts.length)];
}
