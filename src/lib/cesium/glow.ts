/**
 * Draped road light. Lamps are corridors on the ground, never billboards.
 * Arterials are the strong amber. Residential and tertiary streets join at
 * zoom 13 with a softer, narrower glow. Rural tracks stay thin and dim.
 */

import { haversineM, type LngLat } from '../grid3d/geo';
import { AMBER_CORE, AMBER_HALO, DAY_ASPHALT } from './style';
import { CITY_ROAD_ZOOM } from './tiles';

export const USES_BILLBOARD_LAMPS = false;
/** Intersection light is the road corridor. Never a disc, ellipse, or puddle. */
export const USES_INTERSECTION_DISCS = false;
/**
 * Ground polylines sample the terrain this often. The default of 9999 m
 * leaves one chord, which clips into a horizontal band at the screen edge
 * and a floating dash at the horizon.
 */
export const ROAD_DRAPE_M = 80;
/**
 * Foreground roads stay. Dropping the first 160 m left the street under the
 * camera dark. Width, not a clip, keeps that ribbon from filling the bottom edge.
 */
export const ROAD_NEAR_M = 0;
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
  if (zoom < 8.5) return false;
  if (zoom < CITY_ROAD_ZOOM) return bucket === 'arterial' || bucket === 'collector';
  if (bucket === 'arterial' || bucket === 'collector' || bucket === 'neighborhood') return true;
  return zoom >= 15.2;
}

function styleFor(bucket: GlowBucket, night: number, zoom: number): Omit<GlowRun, 'bucket' | 'line'> {
  const n = Math.max(0, Math.min(1, night));
  const regional = zoom < CITY_ROAD_ZOOM;
  const table = {
    arterial: regional
      ? { haloPx: 6.2, corePx: 2.2, haloAlpha: 0.42, coreAlpha: 0.9, hdr: 2.5 }
      : { haloPx: 18, corePx: 4.6, haloAlpha: 0.3, coreAlpha: 0.92, hdr: 2.7 },
    collector: regional
      ? { haloPx: 4.4, corePx: 1.6, haloAlpha: 0.3, coreAlpha: 0.72, hdr: 2.1 }
      : { haloPx: 11, corePx: 3.1, haloAlpha: 0.16, coreAlpha: 0.72, hdr: 2.15 },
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

/**
 * City zoom keeps the nearest of each class. A rank-only cap fills up with
 * chopped trunk segments and the tertiary/minor grid never gets drawn.
 */
function selectRoads(roads: RoadLine[], zoom: number, cap?: number): RoadLine[] {
  const visible = roads.filter((road) => road.line.length >= 2 && glowVisible(glowBucket(road.cls), zoom));
  if (zoom < CITY_ROAD_ZOOM) {
    return visible
      .sort((a, b) => RANK[glowBucket(a.cls)] - RANK[glowBucket(b.cls)] || a.distM - b.distM)
      .slice(0, cap ?? 6000);
  }
  // High enough that an oblique town (Longmont through Lyons) is not trimmed
  // down to the nearest downtown segments.
  const quotas: Record<GlowBucket, number> = { neighborhood: 5000, collector: 2000, arterial: 2000, rural: 600 };
  const buckets: Record<GlowBucket, RoadLine[]> = { arterial: [], collector: [], neighborhood: [], rural: [] };
  for (const road of visible) buckets[glowBucket(road.cls)].push(road);
  const picked: RoadLine[] = [];
  for (const bucket of ['neighborhood', 'collector', 'arterial', 'rural'] as const) {
    buckets[bucket].sort((a, b) => a.distM - b.distM);
    picked.push(...buckets[bucket].slice(0, quotas[bucket]));
  }
  return cap == null ? picked : picked.slice(0, cap);
}

export function planRoads(roads: RoadLine[], zoom: number, night: number, cap?: number): { runs: GlowRun[]; joints: GlowJoint[] } {
  const ranked = selectRoads(roads, zoom, cap);
  const step = zoom >= 15 ? 1 : zoom >= 13 ? 2 : 3;
  const runs: GlowRun[] = ranked.map((road) => {
    const bucket = glowBucket(road.cls);
    return { bucket, line: simplifyLine(road.line, step), ...styleFor(bucket, night, zoom) };
  });
  // No intersection discs. A draped ellipse clips into a crescent on a slope.
  return { runs, joints: [] };
}

/**
 * Oblique picks can report a lower zoom than the link that placed the camera.
 * Until the user actually moves, the commanded zoom wins so a Day → Night
 * toggle at zoom 13.4 still loads the city grid.
 */
export function roadZoomFor(commandedZoom: number, pickedZoom: number, userMoved: boolean): number {
  if (!userMoved && Number.isFinite(commandedZoom)) return Math.max(commandedZoom, pickedZoom);
  return pickedZoom;
}

/** Camera plus lighting. A preset change is a different key even when the camera is still. */
export function roadReloadKey(
  zoom: number,
  lon: number,
  lat: number,
  pitch: number,
  bearing: number,
  preset: string,
  cityLights: boolean,
): string {
  return [
    preset,
    cityLights ? '1' : '0',
    zoom.toFixed(2),
    lon.toFixed(4),
    lat.toFixed(4),
    pitch.toFixed(1),
    bearing.toFixed(0),
  ].join('|');
}

export type BuiltGlow = {
  bucket: GlowBucket;
  line: LngLat[];
  haloPx: number;
  corePx: number;
  haloAlpha: number;
  coreAlpha: number;
  asphalt: string;
  core: string;
  halo: string;
  night: boolean;
};

/** Pieces the draper will actually build for this camera. Night keeps the glow; day is asphalt. */
export function buildRoadGlow(
  roads: RoadLine[],
  zoom: number,
  night: number,
  camLng: number,
  camLat: number,
): BuiltGlow[] {
  const planned = planRoads(roads, zoom, night);
  const nightRoads = night > 0.45;
  const farM = roadFarM(zoom);
  const out: BuiltGlow[] = [];
  for (const run of planned.runs) {
    const pieces = [
      ...clipRoadLine(run.line, camLng, camLat, 0, 500),
      ...clipRoadLine(run.line, camLng, camLat, 500, farM),
    ];
    for (const line of pieces) {
      if (line.length < 2) continue;
      const dist = roadDistance(line, camLng, camLat);
      const px = roadWidthPx(dist, run.haloPx, run.corePx, zoom);
      out.push({
        bucket: run.bucket,
        line,
        haloPx: px.halo,
        corePx: px.core,
        haloAlpha: run.haloAlpha,
        coreAlpha: run.coreAlpha,
        asphalt: run.asphalt,
        core: run.core,
        halo: run.halo,
        night: nightRoads,
      });
    }
  }
  return out;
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

/** Night road light stays on in the foreground. Width, not alpha, thins the near ribbon. */
export function roadGlowAlpha(distM: number): number {
  void distM;
  return 1;
}

/**
 * Pixel width of a draped road. Within 500 m of the camera the core sits in
 * 2–5 px and the halo in 6–10 px, so the street under the lens stays lit
 * without becoming a band. At city zoom the rest of the road keeps the style
 * width (an 18 px arterial halo, a 5 px neighborhood halo). Scaling those by
 * distance turned the oblique Longmont grid into 1 px threads. Regional zoom
 * still thins with distance so a highway stays a ribbon.
 */
export function roadWidthPx(distM: number, haloPx: number, corePx: number, zoom = CITY_ROAD_ZOOM): { halo: number; core: number } {
  const city = zoom >= CITY_ROAD_ZOOM;
  const farHalo = city ? haloPx : haloPx * roadPixelScale(Math.max(distM, 500));
  const farCore = city ? corePx : corePx * roadPixelScale(Math.max(distM, 500));
  if (distM >= 500) {
    if (city) return { halo: haloPx, core: corePx };
    return { halo: haloPx * roadPixelScale(distM), core: corePx * roadPixelScale(distM) };
  }
  const t = Math.max(0, distM / 500);
  const s = t * t;
  return {
    halo: 8 + (farHalo - 8) * s,
    core: 3.2 + (farCore - 3.2) * s,
  };
}

/** City zoom reaches Lyons without the horizon dash. Regional zoom keeps the highway web. */
export function roadFarM(zoom: number): number {
  return zoom >= CITY_ROAD_ZOOM ? 48000 : 160000;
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
