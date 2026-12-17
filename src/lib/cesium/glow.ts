/**
 * Draped road light. Lamps are corridors on the ground, never billboards.
 * Arterials are the strong amber. Residential and tertiary streets join at
 * zoom 13 with a softer, narrower glow. Rural tracks stay thin and dim.
 */

import { haversineM, type LngLat } from '../grid3d/geo';
import { AMBER_CORE, AMBER_HALO, DAY_ASPHALT } from './style';

export const USES_BILLBOARD_LAMPS = false;
/**
 * Ground polylines sample the terrain this often. The default of 9999 m
 * leaves one chord, which clips into a horizontal band at the screen edge
 * and a floating dash at the horizon.
 */
export const ROAD_DRAPE_M = 80;
/** Drop the stub under the camera. It stretches along the bottom edge. */
export const ROAD_NEAR_M = 160;
/** Stop before the horizon clip, which draws a stray dash in the sky. */
export const ROAD_FAR_M = 22000;

export type GlowBucket = 'arterial' | 'collector' | 'neighborhood' | 'rural';

export type RoadLine = {
  cls: string;
  name: string;
  line: LngLat[];
  distM: number;
};

export type GlowRun = {
  bucket: GlowBucket;
  line: LngLat[];
  haloPx: number;
  corePx: number;
  haloAlpha: number;
  coreAlpha: number;
  /** Multiplier above 1 so bloom sees the core and not the labels. */
  hdr: number;
  asphalt: string;
  asphaltAlpha: number;
  core: string;
  halo: string;
};

export type GlowJoint = {
  lng: number;
  lat: number;
  radiusM: number;
  alpha: number;
};

const RANK: Record<GlowBucket, number> = { arterial: 0, collector: 1, neighborhood: 2, rural: 3 };

export function glowBucket(cls: string): GlowBucket {
  if (cls === 'motorway' || cls === 'trunk' || cls === 'primary') return 'arterial';
  if (cls === 'secondary') return 'collector';
  if (cls === 'tertiary' || cls === 'residential' || cls === 'living_street' || cls === 'minor' || cls === 'unclassified') {
    return 'neighborhood';
  }
  return 'rural';
}

export function glowVisible(bucket: GlowBucket, zoom: number): boolean {
  if (zoom < 11) return false;
  if (bucket === 'arterial') return true;
  if (bucket === 'collector') return zoom >= 12.2;
  if (bucket === 'neighborhood') return zoom >= 13;
  return zoom >= 15.2;
}

function styleFor(bucket: GlowBucket, night: number): Omit<GlowRun, 'bucket' | 'line'> {
  const n = Math.max(0, Math.min(1, night));
  const table = {
    arterial: { haloPx: 18, corePx: 4.6, haloAlpha: 0.3, coreAlpha: 0.92, hdr: 2.7 },
    collector: { haloPx: 11, corePx: 3.1, haloAlpha: 0.16, coreAlpha: 0.72, hdr: 2.15 },
    neighborhood: { haloPx: 5.2, corePx: 1.55, haloAlpha: 0.2, coreAlpha: 0.44, hdr: 1.5 },
    rural: { haloPx: 4.5, corePx: 1.5, haloAlpha: 0.055, coreAlpha: 0.32, hdr: 1.35 },
  }[bucket];
  return {
    ...table,
    haloAlpha: table.haloAlpha * n,
    coreAlpha: table.coreAlpha * n,
    hdr: n > 0.35 ? table.hdr : 1,
    asphalt: DAY_ASPHALT,
    asphaltAlpha: 0.92,
    core: AMBER_CORE,
    halo: AMBER_HALO,
  };
}

export function simplifyLine(line: LngLat[], step: number): LngLat[] {
  if (line.length <= 2 || step <= 1) return line;
  const out: LngLat[] = [line[0]];
  for (let i = step; i < line.length - 1; i += step) out.push(line[i]);
  out.push(line[line.length - 1]);
  return out;
}

export function planRoads(roads: RoadLine[], zoom: number, night: number, cap = 1600): { runs: GlowRun[]; joints: GlowJoint[] } {
  const ranked = roads
    .filter((road) => road.line.length >= 2 && glowVisible(glowBucket(road.cls), zoom))
    .sort((a, b) => RANK[glowBucket(a.cls)] - RANK[glowBucket(b.cls)] || a.distM - b.distM)
    .slice(0, cap);
  const step = zoom >= 15 ? 1 : zoom >= 13 ? 2 : 3;
  const runs: GlowRun[] = ranked.map((road) => {
    const bucket = glowBucket(road.cls);
    return { bucket, line: simplifyLine(road.line, step), ...styleFor(bucket, night) };
  });
  return { runs, joints: night > 0.35 ? jointsFor(runs) : [] };
}

/** A point where three or more kept roads meet. The pool is clamped to the ground. */
export function jointsFor(runs: GlowRun[]): GlowJoint[] {
  const buckets = new Map<string, { lng: number; lat: number; n: number; rank: number }>();
  const cell = 0.00012;
  for (const run of runs) {
    if (run.bucket === 'rural' || run.bucket === 'neighborhood') continue;
    const ends = [run.line[0], run.line[run.line.length - 1]];
    for (const [lng, lat] of ends) {
      const key = `${Math.round(lng / cell)}:${Math.round(lat / cell)}`;
      const have = buckets.get(key);
      const rank = run.bucket === 'arterial' ? 2 : 1;
      if (!have) buckets.set(key, { lng, lat, n: 1, rank });
      else {
        have.n += 1;
        have.rank = Math.max(have.rank, rank);
      }
    }
  }
  const joints: GlowJoint[] = [];
  for (const row of buckets.values()) {
    if (row.n < 3) continue;
    const arterial = row.rank >= 2;
    joints.push({
      lng: row.lng,
      lat: row.lat,
      radiusM: arterial ? 22 : 13,
      alpha: arterial ? 0.34 : 0.18,
    });
  }
  return joints.slice(0, 240);
}

/** Inside this distance a road under the camera thins out instead of filling the bottom edge. */
export const ROAD_GLOW_FADE_M = 280;

/** Alpha of night road glow. 1 past {@link ROAD_GLOW_FADE_M}, easing to nothing at the camera. */
export function roadGlowAlpha(distM: number): number {
  if (distM >= ROAD_GLOW_FADE_M) return 1;
  const t = Math.max(0, distM / ROAD_GLOW_FADE_M);
  return t * t;
}

/** Distant halos stay thin. A constant 18 px halo reads as a band across the view. */
export function roadPixelScale(distM: number): number {
  const far = distM < 2800 ? 1 : distM < 8000 ? 0.55 : 0.32;
  if (distM >= ROAD_GLOW_FADE_M) return far;
  const t = Math.max(0, distM / ROAD_GLOW_FADE_M);
  return (0.15 + 0.85 * t * t) * far;
}

/**
 * Break a road into pieces that sit on the visible ground. Points under the
 * camera and past the horizon are what become the edge band and the floating dash.
 */
export function clipRoadLine(
  line: LngLat[],
  camLng: number,
  camLat: number,
  minM = ROAD_NEAR_M,
  maxM = ROAD_FAR_M,
  stepM = ROAD_DRAPE_M,
): LngLat[][] {
  if (line.length < 2) return [];
  const runs: LngLat[][] = [];
  let run: LngLat[] = [];
  const take = (pt: LngLat) => {
    const d = haversineM([camLng, camLat], pt);
    if (d < minM || d > maxM) {
      if (run.length >= 2) runs.push(run);
      run = [];
      return;
    }
    const prev = run[run.length - 1];
    if (!prev || Math.abs(prev[0] - pt[0]) > 1e-8 || Math.abs(prev[1] - pt[1]) > 1e-8) run.push(pt);
  };
  for (let i = 0; i < line.length; i++) {
    if (i === line.length - 1) {
      take(line[i]);
      break;
    }
    const a = line[i];
    const b = line[i + 1];
    const span = haversineM(a, b);
    const steps = Math.max(1, Math.ceil(span / Math.max(20, stepM)));
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      take([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  }
  if (run.length >= 2) runs.push(run);
  return runs;
}

export function roadDistance(line: LngLat[], lng: number, lat: number): number {
  const mid = line[Math.floor(line.length / 2)];
  const end = line[line.length - 1];
  return Math.min(
    haversineM([lng, lat], mid),
    haversineM([lng, lat], line[0]),
    haversineM([lng, lat], end),
  );
}

export function isRailClass(cls: string): boolean {
  return cls === 'rail' || cls === 'light_rail' || cls === 'subway' || cls === 'tram';
}
