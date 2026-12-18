/**
 * Draped road light. One soft pool per street, classified onto terrain so
 * rooftops stay dark above it. Never a billboard, a disc, or a second
 * hard core line (that pair is what reads as twin neon rails).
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
/**
 * Ground polylines sample the terrain this often, in meters. 80 m chords at
 * street level clip through the mesh and come back as broken dashes. 24 m
 * stays on the asphalt.
 */
export const ROAD_DRAPE_M = 24;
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
  // One corridor. The pixel width is the outer honey spill. The warm core
  // is a gaussian inside that width, not a second polyline.
  const table = {
    arterial: regional
      ? { haloPx: 16, corePx: 7, haloAlpha: 0.46, coreAlpha: 0.74, hdr: 2.2 }
      : { haloPx: 52, corePx: 16, haloAlpha: 0.38, coreAlpha: 0.72, hdr: 2.4 },
    collector: regional
      ? { haloPx: 12, corePx: 5, haloAlpha: 0.34, coreAlpha: 0.6, hdr: 2.0 }
      : { haloPx: 36, corePx: 12, haloAlpha: 0.32, coreAlpha: 0.58, hdr: 2.1 },
    neighborhood: { haloPx: 30, corePx: 10, haloAlpha: 0.28, coreAlpha: 0.46, hdr: 1.6 },
    rural: { haloPx: 18, corePx: 6, haloAlpha: 0.14, coreAlpha: 0.26, hdr: 1.3 },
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
  const ranked = selectRoads(joinRoadContinuations(roads), zoom, cap);
  // City streets keep every vertex. Dropping every other point cuts a chord
  // off the pavement, and the chord clips into dashes.
  const step = zoom >= CITY_ROAD_ZOOM ? 1 : zoom >= 11 ? 2 : 3;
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
  /** Along-road lamp count. Integer, so a pool peaks at both ends. */
  repeats: number;
  poolFloor: number;
  poolAmp: number;
};

/**
 * How the pool breathes along the street. Arterials stay nearly even.
 * Residential dips between lamps (`0.25 + 0.75 * wave`) and the lamps sit
 * further apart. The floor never hits zero, so the street does not dash.
 */
export function lampModulation(bucket: GlowBucket): { floor: number; amp: number; spacingM: number } {
  if (bucket === 'arterial') return { floor: 0.7, amp: 0.3, spacingM: 42 };
  if (bucket === 'collector') return { floor: 0.55, amp: 0.45, spacingM: 48 };
  if (bucket === 'neighborhood') return { floor: 0.25, amp: 0.75, spacingM: 58 };
  return { floor: 0.45, amp: 0.35, spacingM: 70 };
}

export function lineLengthM(line: LngLat[]): number {
  let length = 0;
  for (let i = 1; i < line.length; i++) length += haversineM(line[i - 1], line[i]);
  return length;
}

export function lampRepeats(line: LngLat[], bucket: GlowBucket): number {
  const spacing = lampModulation(bucket).spacingM;
  return Math.max(1, Math.round(lineLengthM(line) / spacing));
}

/** Cross-road feather. `t` is 0 at one edge and 1 at the other. Matches the shader. */
export function crossRoadFalloff(t: number): { spill: number; core: number } {
  const d = Math.abs(t - 0.5) * 2;
  return { spill: Math.exp(-d * d * 4), core: Math.exp(-d * d * 14) };
}

/** Along-road lamp. `s` is 0 at the start and 1 at the end. Matches the shader. */
export function lampWave(s: number, repeats: number, floor: number, amp: number): number {
  const wave = 0.5 + 0.5 * Math.cos(s * repeats * Math.PI * 2);
  return floor + amp * wave;
}

/**
 * Ground-polyline fabric. `st.t` runs across the ribbon, `st.s` along it.
 * The fragment shader adds diffuse and emission, so the light lives in
 * emission only. Alpha carries the feather. Classification premultiplies.
 */
export const CITY_LIGHT_SOURCE = `
  czm_material czm_getMaterial(czm_materialInput materialInput) {
    czm_material material = czm_getDefaultMaterial(materialInput);
    vec2 st = materialInput.st;
    float d = abs(st.t - 0.5) * 2.0;
    float spill = exp(-d * d * 4.0);
    float core = exp(-d * d * 14.0);
    float wave = 0.5 + 0.5 * cos(st.s * repeats * 6.28318530718);
    float lamp = poolFloor + poolAmp * wave;
    vec3 warm = mix(spillColor.rgb, midColor.rgb, clamp(spill, 0.0, 1.0));
    warm = mix(warm, coreColor.rgb, core);
    float alpha = lamp * (spill * spillAlpha + core * coreAlpha);
    alpha = clamp(alpha, 0.0, 0.86);
    material.diffuse = vec3(0.0);
    material.emission = czm_gammaCorrect(vec4(warm, 1.0)).rgb;
    material.alpha = alpha;
    return material;
  }
`;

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
      const pool = lampModulation(run.bucket);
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
        repeats: lampRepeats(line, run.bucket),
        poolFloor: pool.floor,
        poolAmp: pool.amp,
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
  if (!city) {
    const scale = roadPixelScale(distM);
    return { halo: haloPx * scale, core: corePx * scale };
  }
  if (distM >= 500) return { halo: haloPx, core: corePx };
  const t = Math.max(0, distM / 500);
  const s = t * t;
  // Stay wide enough that the gaussian has pixels to feather through.
  // A 1 px core is what aliased into crimson dashes.
  const nearHalo = Math.max(haloPx * 0.7, Math.min(28, haloPx));
  const nearCore = Math.max(corePx * 0.7, Math.min(10, corePx));
  return {
    halo: nearHalo + (haloPx - nearHalo) * s,
    core: nearCore + (corePx - nearCore) * s,
  };
}

/** City zoom reaches Lyons without the horizon dash. Regional zoom keeps the highway web. */
export function roadFarM(zoom: number): number {
  return zoom >= CITY_ROAD_ZOOM ? 48000 : 160000;
}

/**
 * Distant regional ribbons thin a little. They stay above 0.7 so a highway
 * does not drop under a pixel and rasterize as a dotted line.
 */
export function roadPixelScale(distM: number): number {
  const far = distM < 2800 ? 1 : distM < 8000 ? 0.84 : 0.7;
  if (distM >= ROAD_GLOW_FADE_M) return far;
  const t = Math.max(0, distM / ROAD_GLOW_FADE_M);
  return Math.max(0.7, (0.7 + 0.3 * t * t) * far);
}

function endpointKey(lng: number, lat: number): string {
  return `${Math.round(lng * 1e5)}:${Math.round(lat * 1e5)}`;
}

/**
 * Tile cuts and intersection splits leave a street as a stack of short
 * pieces. Where exactly two pieces of the same class meet, they are one
 * street and should be one ribbon. A crossing (three or more) stays put.
 */
export function joinRoadContinuations(roads: RoadLine[]): RoadLine[] {
  const groups = new Map<string, RoadLine[]>();
  for (const road of roads) {
    if (road.line.length < 2) continue;
    const list = groups.get(road.cls);
    if (list) list.push(road);
    else groups.set(road.cls, [road]);
  }
  const joined: RoadLine[] = [];
  for (const group of groups.values()) joined.push(...chainOpenRuns(group));
  return joined;
}

function chainOpenRuns(roads: RoadLine[]): RoadLine[] {
  type EndRef = { index: number; atStart: boolean };
  const nodes = new Map<string, EndRef[]>();
  const add = (lng: number, lat: number, ref: EndRef) => {
    const key = endpointKey(lng, lat);
    const list = nodes.get(key);
    if (list) list.push(ref);
    else nodes.set(key, [ref]);
  };
  roads.forEach((road, index) => {
    const first = road.line[0];
    const last = road.line[road.line.length - 1];
    add(first[0], first[1], { index, atStart: true });
    add(last[0], last[1], { index, atStart: false });
  });
  const partner = new Map<string, EndRef>();
  for (const ends of nodes.values()) {
    if (ends.length !== 2 || ends[0].index === ends[1].index) continue;
    partner.set(`${ends[0].index}:${ends[0].atStart ? 's' : 'e'}`, ends[1]);
    partner.set(`${ends[1].index}:${ends[1].atStart ? 's' : 'e'}`, ends[0]);
  }
  const used = new Set<number>();
  const out: RoadLine[] = [];
  for (let seed = 0; seed < roads.length; seed++) {
    if (used.has(seed)) continue;
    used.add(seed);
    const line = roads[seed].line.map((pt) => [pt[0], pt[1]] as LngLat);
    let dist = roads[seed].distM;
    let startRef: EndRef = { index: seed, atStart: true };
    for (let n = 0; n < roads.length; n++) {
      const other = partner.get(`${startRef.index}:${startRef.atStart ? 's' : 'e'}`);
      if (!other || used.has(other.index)) break;
      used.add(other.index);
      dist = Math.min(dist, roads[other.index].distM);
      const extra = roads[other.index].line.map((pt) => [pt[0], pt[1]] as LngLat);
      if (other.atStart) extra.reverse();
      extra.pop();
      line.unshift(...extra);
      startRef = { index: other.index, atStart: !other.atStart };
    }
    let endRef: EndRef = { index: seed, atStart: false };
    for (let n = 0; n < roads.length; n++) {
      const other = partner.get(`${endRef.index}:${endRef.atStart ? 's' : 'e'}`);
      if (!other || used.has(other.index)) break;
      used.add(other.index);
      dist = Math.min(dist, roads[other.index].distM);
      const extra = roads[other.index].line.map((pt) => [pt[0], pt[1]] as LngLat);
      if (!other.atStart) extra.reverse();
      extra.shift();
      line.push(...extra);
      endRef = { index: other.index, atStart: !other.atStart };
    }
    out.push({ ...roads[seed], line, distM: dist });
  }
  return out;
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
