/**
 * Cesium scene constants. No ion token, no paid tiles.
 * Road amber and night roofs live here so the renderer and the tests share them.
 */

import { VOLTAGE_TIERS } from '../gridStyle';
import { voltageHex } from '../grid3d/styleAdapter';
import { mixHex } from '../terrain/blackMarble';
import { waterBodyColor } from '../terrain/cityStyle';
import { metersPerPixel } from './camera';

export const CESIUM_ION_TOKEN = '';

export const TERRARIUM_CREDIT = 'Terrain: AWS Terrarium / Mapzen';
export const VIIRS_URL = 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_Black_Marble/default/2016-01-01/GoogleMapsCompatible_Level8/{z}/{y}/{x}.png';
export const VIIRS_MAX_LEVEL = 8;
export const VIIRS_CREDIT = 'Night lights: NASA VIIRS Black Marble';

/**
 * Analysis basemaps. Public ESRI canvas, no key.
 * Carto dark_nolabels now returns an "API KEY REQUIRED" watermark tile.
 */
export const ANALYSIS_IMAGERY = 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}';
export const ANALYSIS_DAY = 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}';
/**
 * Unloaded night globe. The ESRI dark-gray tiles land on screen at about
 * RGB (22, 29, 43). Cesium's default base is (0, 0, 0.5), which lights up
 * to the lighter sky blue (36, 57, 85) and draws a rectangle wherever a
 * tile has not arrived.
 */
export const NIGHT_GROUND = '#161d2b';
/** Zenith of the night sky. The horizon band is {@link NIGHT_HORIZON}. */
export const NIGHT_SKY = '#08101d';
/** Horizon of the night sky. Deep indigo, not the cyan Rayleigh sky and not black. */
export const NIGHT_HORIZON = '#16243a';
export const DAY_GROUND = '#9aa3ab';
/**
 * Night ESRI World Dark Gray. Brightness stays near 1 so the canvas is not
 * crushed to black. The moon color, not this multiplier, sets the blue-slate.
 */
export const NIGHT_IMAGERY = { brightness: 0.95, contrast: 1, saturation: 0.35 };
/**
 * Moonlight tint. `#708ab5` takes the measured night ground (50, 53, 56)
 * down to about (26, 32, 42) without lowering imagery brightness.
 */
export const MOON_LIGHT = { color: '#708ab5', intensity: 1.05 };
export const NIGHT_EXPOSURE = 1;
/**
 * Night hides SkyAtmosphere. These coefficients only feed the ground-horizon
 * fog, and they are indigo-weighted. Cesium's default Rayleigh (5.5, 13, 28.4)
 * is what paints the sky neon cyan.
 */
export const NIGHT_ATMOSPHERE = {
  skyBrightness: 0,
  skySaturation: 0,
  skyHue: 0,
  groundBrightness: 0,
  groundSaturation: 0,
  groundHue: 0,
  lightIntensity: 1.6,
  rayleigh: [2.0e-6, 3.2e-6, 5.4e-6] as const,
  mie: [1.2e-6, 1.4e-6, 1.8e-6] as const,
};
/** Cesium's daytime scatter, restored when Night is off. */
export const DAY_RAYLEIGH = [5.5e-6, 13.0e-6, 28.4e-6] as const;
export const DAY_MIE = [21.0e-6, 21.0e-6, 21.0e-6] as const;
/** Day analysis imagery. Neutral light gray. Bloom stays off, so this is not a white veil. */
export const DAY_IMAGERY = { brightness: 0.88, contrast: 1.05, saturation: 1 };
/** Day mode does not bloom. Night keeps bloom so the amber streets glow. */
export const DAY_BLOOM_ENABLED = false;
export const DAY_ASPHALT = '#5b626b';
export const DAY_ASPHALT_DARK = '#4a5058';
export const DAY_ASPHALT_LIGHT = '#636a73';
/** Realistic drape. ESRI World Imagery, then USGS if a tile fails to draw. */
export const REALISTIC_IMAGERY = [
  'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
  'https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}',
];

export const OSM_VECTOR_TILES = 'https://tiles.openfreemap.org/planet/{z}/{x}/{y}.pbf';
export const OSM_TILEJSON = 'https://tiles.openfreemap.org/planet';

export const EXAGGERATION_DEFAULT = 1;
export const EXAGGERATION_MIN = 1;
export const EXAGGERATION_MAX = 3;

/**
 * Night city light, 2700K–3200K. Saturated orange (`#ff8c1a`, `#ffae42`) has
 * almost no blue, and HDR plus bloom crush it to crimson on a thin street
 * and to a neon rail on an arterial. These stay warm-white through honey:
 * every stop has G/R ≥ 0.62 and B/R ≥ 0.22.
 */
export const LAMP_CORE = '#fff4d8';
export const LAMP_CORE_SOFT = '#ffe2a8';
export const LAMP_MID = '#ffd07a';
export const LAMP_MID_DEEP = '#f5b858';
export const LAMP_SPILL = '#d4903c';
export const AMBER_CORE = LAMP_CORE;
export const AMBER_HALO = LAMP_SPILL;

/** True when an sRGB night-light pixel cannot fall through to crimson. */
export function nightLightChroma(r: number, g: number, b: number): boolean {
  if (r < 8) return g < 8 && b < 8;
  return g / r >= 0.62 && b / r >= 0.22;
}
export const NIGHT_ROOF = '#1e2a3d';
export const NIGHT_WALL = '#141e2e';
export const NIGHT_ROOF_DARK = '#1a2433';
export const NIGHT_ROOF_LIGHT = '#243144';
export const NIGHT_STEEL = '#2a3138';
export const DAY_ROOF = '#8d8578';
export const NIGHT_WATER = '#0c2230';
export const DUSK_WATER = '#1e4254';

/**
 * Bloom adds the bright extract on top of the frame. Brightness stays next to
 * 0 so amber cores bloom and the dark slate is not pushed down.
 */
export const BLOOM = {
  contrast: 138,
  brightness: -0.02,
  delta: 1.0,
  sigma: 2.6,
  stepSize: 1,
};

function smoothstep(edge0: number, edge1: number, x: number): number {
  const span = edge1 - edge0;
  const t = span === 0 ? 0 : Math.min(1, Math.max(0, (x - edge0) / span));
  return t * t * (3 - 2 * t);
}

/** Honey spill, warm gold, pale gold. The same lamp family as the vector streets. */
const VIIRS_SPILL: readonly [number, number, number] = [0xd4, 0x90, 0x3c];
const VIIRS_SODIUM: readonly [number, number, number] = [0xf5, 0xb8, 0x58];
const VIIRS_CORE: readonly [number, number, number] = [0xff, 0xe2, 0xa8];

function lerpByte(a: number, b: number, t: number): number {
  return Math.round(a + (b - a) * t);
}

/**
 * Grayscale VIIRS luminance → a steep night-light ramp.
 * `t = pow(clamp((L - 0.08) / 0.92, 0, 1), 2.2)`. Alpha is `t` itself, so a
 * dim suburb stays transparent and the blue-slate ground shows through.
 * Color runs honey → warm gold → pale gold. A downtown core is warm-white, not sodium orange.
 */
export function viirsAmberRgba(r: number, g: number, b: number, a = 255): [number, number, number, number] {
  if (a <= 8) return [0, 0, 0, 0];
  const L = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  const raised = Math.min(1, Math.max(0, (L - 0.08) / 0.92));
  const t = raised ** 2.2;
  if (t <= 0.004) return [0, 0, 0, 0];
  const [c0, c1, u] = t <= 0.5 ? [VIIRS_SPILL, VIIRS_SODIUM, t / 0.5] : [VIIRS_SODIUM, VIIRS_CORE, (t - 0.5) / 0.5];
  return [lerpByte(c0[0], c1[0], u), lerpByte(c0[1], c1[1], u), lerpByte(c0[2], c1[2], u), Math.round(t * 255)];
}

export function paintViirsAmber(rgba: Uint8ClampedArray): void {
  for (let i = 0; i < rgba.length; i += 4) {
    const px = viirsAmberRgba(rgba[i], rgba[i + 1], rgba[i + 2], rgba[i + 3]);
    rgba[i] = px[0];
    rgba[i + 1] = px[1];
    rgba[i + 2] = px[2];
    rgba[i + 3] = px[3];
  }
}

/**
 * A transparent edge texel next to a lit one becomes a dark crack once the
 * tile is sampled with linear filtering. Copy the lit neighbor into that
 * single edge pixel. A genuinely dark edge stays clear.
 */
/**
 * `createImageBitmap({ imageOrientation: 'flipY' })` stores geographic south
 * in row 0. A canvas is uploaded with UNPACK_FLIP_Y, which an ImageBitmap is
 * not, so the canvas must be north-up or the whole tile renders upside down
 * and the bright southern row (Longmont, Boulder, north Denver) lands on the
 * dark mountain side of the tile.
 */
export function flipImageRows(rgba: Uint8ClampedArray, width: number, height: number): void {
  if (width < 1 || height < 2) return;
  const row = width * 4;
  const tmp = new Uint8Array(row);
  for (let y = 0; y < height >> 1; y++) {
    const top = y * row;
    const bottom = (height - 1 - y) * row;
    tmp.set(rgba.subarray(top, top + row));
    rgba.copyWithin(top, bottom, bottom + row);
    rgba.set(tmp, bottom);
  }
}

export function sealViirsEdges(rgba: Uint8ClampedArray, width: number, height: number): void {
  if (width < 2 || height < 2) return;
  const at = (x: number, y: number) => (y * width + x) * 4;
  const copyIfEmpty = (dest: number, src: number) => {
    if (rgba[dest + 3] > 8 || rgba[src + 3] < 16) return;
    rgba[dest] = rgba[src];
    rgba[dest + 1] = rgba[src + 1];
    rgba[dest + 2] = rgba[src + 2];
    rgba[dest + 3] = rgba[src + 3];
  };
  for (let x = 0; x < width; x++) {
    copyIfEmpty(at(x, 0), at(x, 1));
    copyIfEmpty(at(x, height - 1), at(x, height - 2));
  }
  for (let y = 0; y < height; y++) {
    copyIfEmpty(at(0, y), at(1, y));
    copyIfEmpty(at(width - 1, y), at(width - 2, y));
  }
}

/**
 * Unlit VIIRS pixels become fully transparent. A leftover navy floor is what
 * draws a hard tile rectangle over the foothills.
 */
export function clearUnlitMarble(rgba: Uint8ClampedArray, floor = 16): void {
  for (let i = 0; i < rgba.length; i += 4) {
    const luma = 0.2126 * rgba[i] + 0.7152 * rgba[i + 1] + 0.0722 * rgba[i + 2];
    if (rgba[i + 3] <= floor || luma < 12) {
      rgba[i] = 0;
      rgba[i + 1] = 0;
      rgba[i + 2] = 0;
      rgba[i + 3] = 0;
    }
  }
}

export function hexRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.replace('#', ''), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/**
 * `globe.baseColor` is not passed through `czm_gammaCorrect`. Imagery is.
 * Under HDR the tonemap then lifts a raw sRGB base into the lighter sky blue
 * outside the loaded tiles. Store the linear value so both land on the same byte.
 */
export function linearGlobeColor(hex: string): [number, number, number] {
  return hexRgb(hex).map((byte) => (byte / 255) ** 2.2) as [number, number, number];
}

/**
 * Night `globe.baseColor` after the moon light. Gamma 2.2 of `#161d2b` is what
 * the 2080 Ti measured as `[0, 20, 39]` outside the loaded tiles: the red
 * channel falls through the tonemap. Raw sRGB `#161d2b` measured `[31, 54, 88]`.
 * These exponents sit between the two, and red is lifted the most, so the
 * unloaded ground lands on the tile color `[22, 29, 43]`.
 */
export function nightGlobeBase(): [number, number, number] {
  const [r, g, b] = hexRgb(NIGHT_GROUND).map((byte) => byte / 255);
  return [r ** 1.36, g ** 1.74, b ** 2.04];
}

/**
 * Black Marble is a soft core halo, not a blanket. Full strength is 0.45 at
 * zoom ≤ 8, then 0.22 at 9.5, 0.08 at 10.5, and gone by 11.5. City zoom stays
 * on the blue-slate ground; the vector roads carry the streets.
 */
export function marbleContinuity(zoom: number, night: number, on: boolean): number {
  if (!on || night <= 0.04) return 0;
  let presence = 0;
  if (zoom <= 8) presence = 0.45;
  else if (zoom < 9.5) presence = 0.45 + (0.22 - 0.45) * smoothstep(8, 9.5, zoom);
  else if (zoom < 10.5) presence = 0.22 + (0.08 - 0.22) * smoothstep(9.5, 10.5, zoom);
  else if (zoom < 11.5) presence = 0.08 * (1 - smoothstep(10.5, 11.5, zoom));
  return Math.max(0, Math.min(1, presence * Math.min(1, night)));
}

/**
 * Clear night leaves fog and the ground atmosphere off. Both are evaluated
 * per terrain tile, and the far/low-zoom tiles pick up a lighter blue that
 * draws a rectangle against the darker center. Weather can still fog.
 */
export function nightGroundHaze(night: boolean, weather: boolean, headlines: string[] = []): { density: number; groundAtmosphere: boolean } {
  if (weather) return { density: fogDensity(night ? 1 : 0, headlines), groundAtmosphere: !night };
  if (night) return { density: 0, groundAtmosphere: false };
  return { density: 0.000012, groundAtmosphere: true };
}

/**
 * HDR writes this dome into a linear buffer and the tonemap applies
 * pow(c, 1/2.2) on the way out. czm_gammaCorrect is pow(c, 2.2) under HDR,
 * which puts #08101d and #16243a back on screen. Skipping it lifts the sky
 * to steel blue.
 */
export const NIGHT_SKY_FABRIC = `
czm_material czm_getMaterial(czm_materialInput materialInput) {
  czm_material material = czm_getDefaultMaterial(materialInput);
  vec3 toEye = (czm_inverseView * vec4(materialInput.positionToEyeEC, 0.0)).xyz;
  vec3 viewDir = normalize(-toEye);
  vec3 up = normalize(czm_viewerPositionWC);
  float elev = clamp(dot(viewDir, up), 0.0, 1.0);
  float t = smoothstep(0.0, 0.7, elev);
  vec3 sky = mix(horizonColor.rgb, zenithColor.rgb, t);
  sky = czm_gammaCorrect(sky);
  material.diffuse = sky;
  material.emission = vec3(0.0);
  material.alpha = 1.0;
  return material;
}
`;

/** Screen byte after the HDR tonemap. linearized matches czm_gammaCorrect. */
export function hdrDisplayedByte(byte: number, linearized: boolean): number {
  const s = Math.min(1, Math.max(0, byte / 255));
  const linear = linearized ? s ** 2.2 : s;
  return Math.round((linear ** (1 / 2.2)) * 255);
}

export function imageryTone(night: number, realistic: boolean): {
  brightness: number;
  saturation: number;
  gamma: number;
  alpha: number;
} {
  if (realistic) {
    return {
      brightness: 1.05 + (0.26 - 1.05) * night,
      saturation: 1 + (0.42 - 1) * night,
      gamma: 1 + (1.28 - 1) * night,
      alpha: 1,
    };
  }
  return {
    brightness: 0.92 + (0.55 - 0.92) * night,
    saturation: 0.85,
    gamma: 1.05,
    alpha: 1 - night * 0.45,
  };
}

/**
 * Terrain shading stays on at night. The night preset points a moon light
 * down from above the horizon; turning lighting off left the foothills flat,
 * and the sun at solar nadir would zero N·L.
 */
export function globeLighting(_night: number): boolean {
  return true;
}

export function fogDensity(night: number, headlines: string[]): number {
  const text = headlines.join(' ').toLowerCase();
  const thick = /fog|mist|haze|smoke|blizzard|snow|freezing fog|low visibility|drizzle/.test(text);
  const base = 0.000018 + Math.max(0, Math.min(1, night)) * 0.00004;
  return thick ? base + 0.00042 : base;
}

export function waterHex(night: number): string {
  const [r, g, b] = waterBodyColor(night).fill;
  return `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

export function buildingRoof(night: number): string {
  if (night >= 0.55) return NIGHT_ROOF;
  if (night <= 0.05) return DAY_ROOF;
  return mixHex(DAY_ROOF, NIGHT_ROOF, night);
}

export function buildingWall(night: number): string {
  if (night >= 0.55) return NIGHT_WALL;
  if (night <= 0.05) return '#7a7268';
  return mixHex('#7a7268', NIGHT_WALL, night);
}

export function tierMinZoom(kv: number | null): number {
  if (kv == null || !Number.isFinite(kv) || kv <= 0 || kv > 1200) return 9;
  const tier = VOLTAGE_TIERS.find((item) => kv >= item.minKv && kv < item.maxKv);
  return tier?.minZoom ?? 9;
}

/** True meters of corridor. Zoom does not change the width. */
export function transmissionWidthM(kv: number | null): number {
  const v = kv == null || kv <= 0 || kv > 1200 ? 69 : kv;
  if (v >= 735) return 26;
  if (v >= 500) return 20;
  if (v >= 345) return 15;
  if (v >= 230) return 11;
  if (v >= 100) return 7.5;
  if (v >= 69) return 5;
  return 3.2;
}

/** Pixel width of a draped line, from the meter width, clamped so a line stays visible. */
export function transmissionPixels(kv: number | null, zoom: number, lat: number): number {
  const px = transmissionWidthM(kv) / Math.max(0.05, metersPerPixel(zoom, lat));
  return Math.max(1.15, Math.min(14, px));
}

/**
 * Far lines lose opacity. The floor stays above zero so a line dims
 * instead of disappearing.
 */
export function farLineOpacity(zoom: number, minZoom: number, distanceT: number): number {
  const tier = zoom + 0.35 < minZoom ? 0.28 : 0.94;
  const far = 1 - 0.62 * Math.min(1, Math.max(0, distanceT));
  return Math.max(0.14, Math.min(0.96, tier * far));
}

export function lineColor(kv: number | null, realistic: boolean): string {
  const safe = kv == null || kv <= 0 || kv > 1200 ? null : kv;
  const hex = voltageHex(safe);
  if (!realistic) return hex;
  return mixHex('#5c656e', hex, 0.28);
}

export function cleanVoltage(value: unknown): number | null {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n) || n <= 0 || n > 1200) return null;
  return n;
}

export function substationSizeM(kv: number | null): number {
  const v = kv ?? 69;
  if (v >= 500) return 150;
  if (v >= 345) return 110;
  if (v >= 230) return 80;
  if (v >= 100) return 55;
  return 36;
}

export function plantColumnM(mw: number): number {
  return Math.min(220, 16 + Math.sqrt(Math.max(0, mw)) * 1.35);
}

/** Mast cross-section in meters. Slim steel, not a multi-meter plank. */
export function towerFootprintM(kind: string): { width: number; depth: number } {
  if (kind === 'monopole') return { width: 1.15, depth: 1.15 };
  if (kind === 'h-frame') return { width: 0.7, depth: 0.7 };
  return { width: 2, depth: 2 };
}

/** Crossarm length in meters. 0 skips the arm (a monopole is just the mast). */
export function towerCrossarmM(kind: string): number {
  if (kind === 'monopole') return 0;
  if (kind === 'h-frame') return 9;
  return 11;
}
