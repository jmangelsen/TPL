/**
 * Day and night colors for the draped city: real-width streets, sidewalks,
 * and plain building masses. No facade texture.
 */

/** Buildings are clean volumes. This stays false so a window texture cannot sneak back in. */
export const BUILDING_FACADE_TEXTURE = false;

export const STREET_MIN_ZOOM = 12;
export const SIDEWALK_MIN_ZOOM = 16;
/** City-scale oblique views (about z13) still need masses, not only a downtown disk. */
export const MASS_MIN_ZOOM = 13;
export const SIDEWALK_WIDTH_M = 2;

const DAY_WALL: [number, number, number, number] = [150, 142, 132, 255];
const DAY_ROOF: [number, number, number, number] = [118, 112, 102, 255];
const DAY_AO: [number, number, number, number] = [96, 90, 82, 255];
/** Dark slate, the light end of the locked night range, so a mass reads against the ground. */
const NIGHT_WALL: [number, number, number, number] = [52, 59, 68, 255];
/** A step lighter than the wall so the roof plane reads. */
const NIGHT_ROOF: [number, number, number, number] = [80, 90, 102, 255];
const NIGHT_EDGE: [number, number, number, number] = [84, 94, 106, 230];
const WARM: [number, number, number] = [255, 168, 88];

/**
 * Day masses take the scene sun. Night masses are unlit.
 * `material: false` does not set the unlit flag, and the night ambient is a dim blue that crushes a dark albedo to a hole.
 */
export function buildingMaterial(night: number): {
  unlit?: boolean;
  ambient: number;
  diffuse: number;
  shininess: number;
  specularColor: [number, number, number];
} {
  if (night >= 0.35) return { unlit: true, ambient: 1, diffuse: 0, shininess: 1, specularColor: [0, 0, 0] };
  return { ambient: 0.42, diffuse: 0.74, shininess: 4, specularColor: [32, 32, 36] };
}

/**
 * Distant masses take a soft shade in the same family as the near wall.
 * Ambient stays above the near mass so a face turned from the sun is gray,
 * not a black slab and not an unlit cream.
 */
export function farBuildingMaterial(night: number): {
  unlit?: boolean;
  ambient: number;
  diffuse: number;
  shininess: number;
  specularColor: [number, number, number];
} {
  if (night >= 0.35) return { unlit: true, ambient: 1, diffuse: 0, shininess: 1, specularColor: [0, 0, 0] };
  return { ambient: 0.58, diffuse: 0.5, shininess: 2, specularColor: [16, 16, 18] };
}

export function farBuildingColor(night: number): [number, number, number, number] {
  // Dim warm mass. A cool light grey reads as an untextured placeholder slab.
  return night >= 0.35 ? [108, 94, 82, 255] : [164, 156, 144, 255];
}

export function farRoofColor(night: number): [number, number, number, number] {
  return night >= 0.35 ? [120, 106, 92, 255] : [148, 140, 128, 255];
}

/**
 * Lakes are a light natural blue with a pale edge and a thin sheen.
 * Yellow and orange stay on the voltage lines.
 */
export const WATER_FILL: [number, number, number, number] = [88, 154, 176, 214];
export const WATER_SHEEN: [number, number, number, number] = [214, 232, 236, 40];
export const WATER_EDGE: [number, number, number, number] = [198, 222, 228, 128];
export const WATERWAY_COLOR: [number, number, number, number] = [112, 148, 160, 186];

export type WaterClock = 'day' | 'dusk' | 'night';

export function waterClock(night: number): WaterClock {
  if (night >= 0.72) return 'night';
  if (night >= 0.28) return 'dusk';
  return 'day';
}

/** Day stays a light natural blue. Dusk and night step down so a pond is not a day plate. */
export function waterBodyColor(night: number): {
  fill: [number, number, number, number];
  sheen: [number, number, number, number];
  edge: [number, number, number, number];
  way: [number, number, number, number];
} {
  const clock = waterClock(night);
  if (clock === 'night') {
    return {
      fill: [22, 48, 66, 230],
      sheen: [40, 72, 92, 36],
      edge: [64, 108, 128, 150],
      way: [48, 104, 128, 220],
    };
  }
  if (clock === 'dusk') {
    return {
      fill: [30, 66, 84, 214],
      sheen: [80, 112, 124, 30],
      edge: [90, 124, 136, 120],
      way: [64, 104, 120, 190],
    };
  }
  return { fill: WATER_FILL, sheen: WATER_SHEEN, edge: WATER_EDGE, way: WATERWAY_COLOR };
}
/** Basemap lakes. Lighter than the old near-black navy, still clear of the voltage hues. */
export const BASEMAP_WATER = '#3f7386';
export const BASEMAP_WATERWAY = '#7094a0';

/** Pixel width by waterway class. Regional zoom stays thin; ditches stay thinner than rivers. */
export function waterwayWidthPx(kind: string | null | undefined, zoom: number): number {
  const z = Number.isFinite(zoom) ? zoom : 12;
  const t = Math.min(1, Math.max(0, (z - 8) / 7));
  const span: Record<string, [number, number]> = {
    river: [1.15, 3.2],
    stream: [0.55, 1.6],
    canal: [0.45, 1.35],
    ditch: [0.28, 0.85],
    drain: [0.28, 0.85],
  };
  const pair = span[kind ?? ''] ?? [0.4, 1.1];
  return pair[0] + (pair[1] - pair[0]) * t;
}

/** Basemap waterway width. Class sets the thickness, and regional zoom stays thin. */
export function basemapWaterwayWidth(): unknown[] {
  const stop = (zoom: number): unknown[] => [
    'match', ['get', 'class'],
    'river', waterwayWidthPx('river', zoom),
    'stream', waterwayWidthPx('stream', zoom),
    'canal', waterwayWidthPx('canal', zoom),
    'ditch', waterwayWidthPx('ditch', zoom),
    'drain', waterwayWidthPx('drain', zoom),
    waterwayWidthPx(null, zoom),
  ];
  return ['interpolate', ['linear'], ['zoom'], 9, stop(9), 13, stop(13), 16, stop(16)];
}

export interface StreetClass {
  id: string;
  classes: string[];
  widthM: number;
}

/**
 * Asphalt width in true meters. A motorway way is one carriageway.
 * The ribbon is a ground polygon of this width, so zoom, pitch, and relief do not scale it.
 * Residential includes the `minor` tag the dark style uses.
 */
export const STREET_CLASSES: StreetClass[] = [
  { id: 'motorway', classes: ['motorway'], widthM: 13 },
  { id: 'trunk', classes: ['trunk'], widthM: 16 },
  { id: 'primary', classes: ['primary'], widthM: 14 },
  { id: 'secondary', classes: ['secondary'], widthM: 12 },
  { id: 'tertiary', classes: ['tertiary'], widthM: 12 },
  { id: 'residential', classes: ['residential', 'living_street', 'minor', 'unclassified'], widthM: 8 },
  { id: 'service', classes: ['service'], widthM: 6 },
];

const WIDTH_BY_CLASS = new Map<string, number>();
for (const group of STREET_CLASSES) {
  for (const cls of group.classes) WIDTH_BY_CLASS.set(cls, group.widthM);
}

/** OSM `lanes` may be a number or a split value such as "2;3". */
export function laneCount(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value;
  const text = String(value ?? '').trim();
  if (!text || text === 'undefined' || text === 'null') return null;
  const parts = text.split(/[;,|]/).map((part) => Number(part.trim())).filter((n) => Number.isFinite(n) && n > 0);
  if (!parts.length) return null;
  return Math.max(...parts);
}

/**
 * Asphalt width in meters. With no lane count, the class default is used.
 * A mapped lane count is 3.4 m per lane plus a shoulder on the highway classes,
 * and it cannot shrink an arterial down to a residential street.
 */
export function roadWidthMeters(cls: string, lanes?: number | null): number | null {
  const base = WIDTH_BY_CLASS.get(cls);
  if (base == null) return null;
  if (lanes == null || !Number.isFinite(lanes) || lanes < 2) return base;
  const shoulder = cls === 'motorway' || cls === 'trunk' ? 2 : cls === 'primary' ? 1.2 : 0;
  const fromLanes = lanes * 3.4 + shoulder;
  const highway = cls === 'motorway' || cls === 'trunk' || cls === 'primary';
  const lo = base * (highway ? 0.85 : 0.75);
  const hi = cls === 'motorway' || cls === 'trunk' ? 22 : cls === 'primary' ? 20 : Math.max(base, 12);
  return Math.round(Math.min(hi, Math.max(lo, fromLanes)) * 10) / 10;
}

/** Meter width of the ribbon. Zoom and exaggeration are ignored on purpose: there is no pixel floor. */
export function ribbonWidthM(cls: string, _zoom?: number, _exaggeration?: number, lanes?: number | null): number | null {
  return roadWidthMeters(cls, lanes);
}

/**
 * Deck.gl's meter stroke multiplies by 1/cos(latitude) on top of a scale that
 * already includes that factor, so an 8 m road draws about 30% wide. Multiplying
 * the stroke by cos(latitude) cancels it. The factor does not depend on zoom,
 * pitch, or relief.
 */
export function ribbonWidthScale(lat: number): number {
  const c = Math.cos((lat * Math.PI) / 180);
  return c > 0.25 ? c : 0.25;
}

/** Curb sits 2 m outside the asphalt edge. */
export function curbOffsetMeters(widthM: number): number {
  return widthM / 2 + 2;
}

export function metersPerPixel(lat: number, zoom: number): number {
  return (156543.03392 * Math.cos((lat * Math.PI) / 180)) / 2 ** zoom;
}

/**
 * Ground distance from the screen center to the far corner of a pitched view.
 * This is the benchmark for which buildings belong in frame. It grows with
 * pitch and shrinks with zoom. It is not a fixed downtown radius.
 */
export function visibleMassRadiusM(
  zoom: number,
  pitchDeg: number,
  lat: number,
  widthPx = 1280,
  heightPx = 800,
): number {
  const mpp = metersPerPixel(lat, zoom);
  if (!Number.isFinite(mpp) || mpp <= 0) return 2200;
  const pitch = Math.min(78, Math.max(0, pitchDeg)) * Math.PI / 180;
  const stretch = 1 / Math.max(0.22, Math.cos(pitch));
  const diag = Math.hypot(Math.max(320, widthPx) / 2, Math.max(240, heightPx) / 2) * mpp * stretch;
  return Math.min(14000, Math.max(700, diag));
}

/** Nadir screen pixels of a meter width. Not a line width, and not a minimum. */
export function ribbonPixels(widthM: number, lat: number, zoom: number): number {
  const mpp = metersPerPixel(lat, zoom);
  if (!Number.isFinite(mpp) || mpp <= 0) return 0;
  return widthM / mpp;
}

/**
 * Pixel floor for z12–14, where an 8 m street is under a pixel and disappears
 * into the ground. The floor holds through zoom 14 and gives way to the meter
 * width by zoom 15.2. The casing is wider than the fill so the edge reads.
 */
export function roadMinPixels(cls: string, zoom: number): { fill: number; casing: number } {
  const z = Number.isFinite(zoom) ? zoom : 13;
  const span = Math.min(1, Math.max(0, (z - 14) / 1.25));
  const wide = cls === 'motorway' || cls === 'trunk' ? 3.6
    : cls === 'primary' || cls === 'secondary' ? 3.0
    : cls === 'tertiary' ? 2.6
    : 2.2;
  const fill = wide + (0.55 - wide) * span;
  const casing = fill + 1.35 + (0.25 - 1.35) * span;
  return { fill, casing };
}

/**
 * Night factor used to paint roads. Once the preset has settled on full night,
 * a follow-up pass that still carries the day factor must not repaint the cool gray.
 */
export function settledRoadNight(followUp: number, fullNight: boolean): number {
  if (fullNight) return 1;
  return Math.max(0, Math.min(1, followUp));
}

/**
 * Night asphalt under streetlights. Warm-neutral, and lighter than the day
 * analysis gray, so the network still reads as a lit city. Arterials are a
 * step lighter than residential. Yellow and orange stay with the voltage bands.
 */
export const NIGHT_ROAD: Record<string, [number, number, number]> = {
  motorway: [176, 160, 142],
  trunk: [172, 156, 140],
  primary: [168, 154, 138],
  secondary: [158, 144, 128],
  tertiary: [152, 138, 124],
  residential: [148, 134, 120],
};

export function nightRoadRgb(cls: string): [number, number, number] {
  return NIGHT_ROAD[cls] ?? NIGHT_ROAD.residential;
}

/**
 * Day color by class. Cool grays only: yellow and orange are voltage colors
 * (115 kV and 230 kV) and must not be reused on a road. At night the same
 * classes shift onto the lit asphalt, which is what has to reach the screen.
 */
export function streetColor(cls: string, night: number): string {
  // Cool and light against the near-black land. Blue stays above red, clear of voltage yellow and orange.
  const day: Record<string, string> = {
    motorway: '#d5e0ec',
    trunk: '#c9d6e4',
    primary: '#d0dbe8',
    secondary: '#c3d0de',
    tertiary: '#b6c5d4',
  };
  const hex = day[cls] ?? '#a9b9c9';
  if (night < 0.35) return hex;
  const n = Number.parseInt(hex.slice(1), 16);
  const toward = nightRoadRgb(cls);
  const mix = (channel: number, index: number) => Math.round(channel * (1 - night) + toward[index] * night);
  return `#${mix((n >> 16) & 255, 0).toString(16).padStart(2, '0')}${mix((n >> 8) & 255, 1).toString(16).padStart(2, '0')}${mix(n & 255, 2).toString(16).padStart(2, '0')}`;
}

/** True when a hex sits in the yellow–orange band used by 100–344 kV lines. */
export function conflictsWithVoltage(hex: string): boolean {
  const n = Number.parseInt(hex.replace('#', ''), 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return r > 160 && g > 90 && b < 120 && r - b > 50;
}

export function asphaltColor(night: number): string {
  return night >= 0.35 ? '#2a3038' : '#7a8490';
}

export function asphaltEdgeColor(night: number): string {
  return night >= 0.35 ? '#3e3934' : '#a09990';
}

/** One casing, darker than the fill. Night is a warm curb, not a black gap and not a voltage hue. */
export function roadCasingColor(night: number): string {
  // A near-black night casing draws a second road beside the asphalt. The edge stays warm and darker than the fill.
  return night >= 0.35 ? '#5c5248' : '#121820';
}

export function concreteColor(night: number): string {
  return night >= 0.35 ? '#5c564f' : '#cbc3b8';
}

export function offsetPolyline(line: [number, number][], meters: number): [number, number][] {
  if (line.length < 2 || meters === 0) return line.map((p) => [p[0], p[1]]);
  const origin = line[0];
  const lat = origin[1] * Math.PI / 180;
  const mx = 111320 * Math.cos(lat);
  const my = 110540;
  const local = line.map(([lng, y]) => [(lng - origin[0]) * mx, (y - origin[1]) * my]);
  const out: [number, number][] = [];
  for (let i = 0; i < local.length; i++) {
    const a = local[Math.max(0, i - 1)];
    const b = local[Math.min(local.length - 1, i + 1)];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy) || 1;
    const x = local[i][0] + (-dy / len) * meters;
    const y = local[i][1] + (dx / len) * meters;
    out.push([origin[0] + x / mx, origin[1] + y / my]);
  }
  return out;
}

export function pointNearPath(
  lng: number,
  lat: number,
  paths: [number, number][][],
  withinM: number,
  meters: (aLng: number, aLat: number, bLng: number, bLat: number) => number,
): boolean {
  const within = withinM * withinM;
  for (const path of paths) {
    for (const p of path) {
      const d = meters(lng, lat, p[0], p[1]);
      if (d * d <= within) return true;
    }
  }
  return false;
}

export interface WallBand {
  fromM: number;
  heightM: number;
  color: [number, number, number, number];
}

function mixTowardWarm(
  base: [number, number, number, number],
  night: number,
  spill: number,
  heightT: number,
): [number, number, number, number] {
  const fade = (1 - Math.min(1, Math.max(0, heightT))) ** 1.8;
  const amount = Math.max(0, Math.min(1, night)) * Math.max(0, Math.min(1, spill)) * 0.34 * fade;
  return [
    Math.round(base[0] + (WARM[0] - base[0]) * amount),
    Math.round(base[1] + (WARM[1] - base[1]) * amount),
    Math.round(base[2] + (WARM[2] - base[2]) * amount),
    255,
  ];
}

/** Wall slices in meters above the pad. Day is one tone plus a short darker base. Night warms the base and fades up. */
export function wallBands(heightM: number, night: number, spill: number): WallBand[] {
  const h = Math.max(2.4, heightM);
  if (night < 0.35) {
    const ao = Math.min(1.6, h * 0.2);
    if (h < 4.5) return [{ fromM: 0, heightM: h, color: DAY_WALL }];
    return [
      { fromM: 0, heightM: ao, color: DAY_AO },
      { fromM: ao, heightM: h - ao, color: DAY_WALL },
    ];
  }
  const cuts = [0, 0.22, 0.55, 1];
  const bands: WallBand[] = [];
  for (let i = 0; i < 3; i++) {
    const from = h * cuts[i];
    const to = h * cuts[i + 1];
    const mid = (cuts[i] + cuts[i + 1]) / 2;
    bands.push({ fromM: from, heightM: to - from, color: mixTowardWarm(NIGHT_WALL, night, spill, mid) });
  }
  return bands;
}

export function roofColor(night: number): [number, number, number, number] {
  return night >= 0.35 ? NIGHT_ROOF : DAY_ROOF;
}

export function edgeColor(night: number): [number, number, number, number] {
  return night >= 0.35 ? NIGHT_EDGE : [58, 52, 46, 220];
}

export function wallTopColor(night: number): [number, number, number, number] {
  const bands = wallBands(12, night, 0);
  return bands[bands.length - 1].color;
}
