/**
 * Display tone map for NASA Black Marble (VIIRS) PNG tiles.
 *
 * The public WMTS tiles are an 8-bit picture, not raw radiance. Empty land sits
 * on a lifted navy floor (about luma 20–30), and city cores are clipped near
 * white. Drawn raw, that floor becomes a cream fog and the 500 m cells read as
 * blocks. This curve pulls the floor to true black, log-compresses a gamma
 * estimate of the remaining light, and paints a dark sodium-amber ramp whose
 * alpha never exceeds {@link MARBLE_OPACITY_CAP}. The drape is regional only.
 */

export const MARBLE_FLOOR = 40;
/** Straight alpha. The raster shader re-premultiplies, so this is the visual cap. */
export const MARBLE_OPACITY_CAP = 0.4;
/** Output tile size. The source is 256 px at zoom 8; 512 plus a blur hides the cells. */
export const MARBLE_TILE_PX = 512;
/** Broad blur in source pixels. Scaled up with the 512 px tile so 500 m cells melt. */
export const MARBLE_BLUR_RADIUS = 2;

const SIGNAL_CUTOFF = 0.035;

/** Dark amber through sodium. A clipped core stays amber; it does not go white. */
const RAMP: { t: number; rgb: [number, number, number] }[] = [
  { t: 0, rgb: [0, 0, 0] },
  { t: 0.28, rgb: [96, 40, 8] },
  { t: 0.62, rgb: [158, 74, 18] },
  { t: 1, rgb: [196, 108, 36] },
];

export function marbleLuma(r: number, g: number, b: number): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function rampColor(t: number): [number, number, number] {
  let i = 1;
  while (i < RAMP.length - 1 && RAMP[i].t < t) i++;
  const left = RAMP[i - 1];
  const right = RAMP[i];
  const u = (t - left.t) / (right.t - left.t);
  return [
    Math.round(left.rgb[0] + (right.rgb[0] - left.rgb[0]) * u),
    Math.round(left.rgb[1] + (right.rgb[1] - left.rgb[1]) * u),
    Math.round(left.rgb[2] + (right.rgb[2] - left.rgb[2]) * u),
  ];
}

/**
 * 0–1 luminance above the black floor → RGBA.
 * The whole field stays sodium-amber and under the opacity cap.
 */
export function toneFromUnit(unit: number): [number, number, number, number] {
  if (unit <= 0.02) return [0, 0, 0, 0];
  const energy = Math.pow(Math.min(1, unit), 1.45);
  const glow = Math.log1p(energy * 10) / Math.log1p(10);
  if (glow < SIGNAL_CUTOFF) return [0, 0, 0, 0];
  const [rr, gg, bb] = rampColor(glow);
  const alpha = Math.min(MARBLE_OPACITY_CAP, MARBLE_OPACITY_CAP * Math.pow(glow, 0.8));
  if (alpha < 0.02) return [0, 0, 0, 0];
  return [rr, gg, bb, Math.round(alpha * 255)];
}

/** One source pixel. Full white is the brightest core and still under the cap. */
export function toneMapPixel(r: number, g: number, b: number): [number, number, number, number] {
  const n = (marbleLuma(r, g, b) - MARBLE_FLOOR) / (255 - MARBLE_FLOOR);
  return toneFromUnit(n > 0 ? Math.min(1, n) : 0);
}

export function toneMapBlackMarble(rgba: Uint8ClampedArray): Uint8ClampedArray {
  const out = new Uint8ClampedArray(rgba.length);
  for (let i = 0; i < rgba.length; i += 4) {
    const px = toneMapPixel(rgba[i], rgba[i + 1], rgba[i + 2]);
    out[i] = px[0];
    out[i + 1] = px[1];
    out[i + 2] = px[2];
    out[i + 3] = px[3];
  }
  return out;
}

/** Separable box blur. A light radius feathers 500 m cells without melting the metro. */
export function blurRgba(src: Uint8ClampedArray, width: number, height: number, radius: number): Uint8ClampedArray {
  if (radius <= 0) return src.slice();
  const tmp = new Uint8ClampedArray(src.length);
  const out = new Uint8ClampedArray(src.length);
  const div = radius * 2 + 1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let k = -radius; k <= radius; k++) {
        const xx = Math.min(width - 1, Math.max(0, x + k));
        const i = (y * width + xx) * 4;
        r += src[i];
        g += src[i + 1];
        b += src[i + 2];
        a += src[i + 3];
      }
      const o = (y * width + x) * 4;
      tmp[o] = r / div;
      tmp[o + 1] = g / div;
      tmp[o + 2] = b / div;
      tmp[o + 3] = a / div;
    }
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let k = -radius; k <= radius; k++) {
        const yy = Math.min(height - 1, Math.max(0, y + k));
        const i = (yy * width + x) * 4;
        r += tmp[i];
        g += tmp[i + 1];
        b += tmp[i + 2];
        a += tmp[i + 3];
      }
      const o = (y * width + x) * 4;
      out[o] = r / div;
      out[o + 1] = g / div;
      out[o + 2] = b / div;
      out[o + 3] = a / div;
    }
  }
  return out;
}

function blurFloat(src: Float32Array, width: number, height: number, radius: number): Float32Array {
  if (radius <= 0) return src;
  const tmp = new Float32Array(src.length);
  const out = new Float32Array(src.length);
  const div = radius * 2 + 1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sum = 0;
      for (let k = -radius; k <= radius; k++) sum += src[y * width + Math.min(width - 1, Math.max(0, x + k))];
      tmp[y * width + x] = sum / div;
    }
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sum = 0;
      for (let k = -radius; k <= radius; k++) sum += tmp[Math.min(height - 1, Math.max(0, y + k)) * width + x];
      out[y * width + x] = sum / div;
    }
  }
  return out;
}

/**
 * Blur the luminance first, then tone-map, so a 500 m cell becomes a glow
 * instead of a hard square. A short second blur feathers whatever remains.
 */
export function renderMarblePixels(rgba: Uint8ClampedArray, width: number, height: number): Uint8ClampedArray {
  const luma = new Float32Array(width * height);
  for (let p = 0, i = 0; p < luma.length; p++, i += 4) {
    const n = (marbleLuma(rgba[i], rgba[i + 1], rgba[i + 2]) - MARBLE_FLOOR) / (255 - MARBLE_FLOOR);
    luma[p] = n > 0 ? Math.min(1, n) : 0;
  }
  const radius = Math.max(MARBLE_BLUR_RADIUS, Math.round(width / 36));
  const broad = blurFloat(luma, width, height, radius);
  const mapped = new Uint8ClampedArray(rgba.length);
  for (let p = 0, i = 0; p < luma.length; p++, i += 4) {
    const px = toneFromUnit(broad[p]);
    mapped[i] = px[0];
    mapped[i + 1] = px[1];
    mapped[i + 2] = px[2];
    mapped[i + 3] = px[3];
  }
  return blurRgba(mapped, width, height, Math.max(1, Math.round(radius / 5)));
}

/** Full through zoom 9, gone by zoom 10. Closer views use point lights instead. */
export function viirsZoomFade(zoom: number): number {
  const start = 9;
  const end = 10;
  if (zoom <= start) return 1;
  if (zoom >= end) return 0;
  return (end - zoom) / (end - start);
}

/**
 * Regional raster strength. The tone-mapped tiles already carry city alpha;
 * drawing them at full layer opacity plus-lighter paints brown metro plates
 * over the night ground. A low cap keeps a faint city hint and leaves the
 * basemap near-black. Close zooms still drop the drape entirely.
 */
export const VIIRS_REGIONAL_OPACITY = 0.2;

export function viirsLayerOpacity(zoom: number, night: number, on: boolean): number {
  if (!on || night <= 0.04) return 0;
  return Math.max(0, Math.min(1, night * viirsZoomFade(zoom) * VIIRS_REGIONAL_OPACITY));
}

/** Near-black blue sheet over the basemap and imagery. Lights and labels stay above it. */
export function nightVeilOpacity(night: number): number {
  if (night <= 0) return 0;
  return Math.min(0.72, night * 0.72);
}

export function mixHex(a: string, b: string, t: number): string {
  const amount = Math.max(0, Math.min(1, t));
  const parse = (hex: string) => {
    const n = parseInt(hex.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  };
  const from = parse(a);
  const to = parse(b);
  const out = from.map((v, i) => Math.round(v + (to[i] - v) * amount));
  return `#${out.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

/** A small push toward warm white so a line still reads on a dim city core. */
export function emissiveLineColor(hex: string, night: number): string {
  return mixHex(hex, '#fff6e8', Math.max(0, Math.min(1, night)) * 0.22);
}
