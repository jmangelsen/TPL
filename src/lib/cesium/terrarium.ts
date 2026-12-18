/**
 * AWS Terrarium / Mapzen elevation tiles. Public, no key.
 * height = (R * 256 + G + B / 256) - 32768
 */

export const TERRARIUM_URL = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
export const TERRARIUM_MAX_LEVEL = 15;
export const TERRARIUM_SAMPLE = 65;

export function terrariumTileUrl(z: number, x: number, y: number): string {
  return TERRARIUM_URL.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y));
}

export function terrariumHeight(r: number, g: number, b: number): number {
  return r * 256 + g + b / 256 - 32768;
}

/** One elevation per pixel. Row 0 is the north edge of the tile, matching the PNG. */
export function decodeTerrarium(rgba: Uint8ClampedArray, width: number, height: number): Float32Array {
  const out = new Float32Array(width * height);
  for (let p = 0, i = 0; p < out.length; p++, i += 4) {
    out[p] = terrariumHeight(rgba[i], rgba[i + 1], rgba[i + 2]);
  }
  return out;
}

/** Bilinear resample. Both grids are north-up and row-major. */
export function resampleHeights(src: Float32Array, srcSize: number, dstSize: number): Float32Array {
  const out = new Float32Array(dstSize * dstSize);
  if (srcSize <= 1 || dstSize <= 1) return out;
  const max = srcSize - 1;
  for (let y = 0; y < dstSize; y++) {
    const v = (y / (dstSize - 1)) * max;
    const y0 = Math.floor(v);
    const y1 = Math.min(max, y0 + 1);
    const fy = v - y0;
    for (let x = 0; x < dstSize; x++) {
      const u = (x / (dstSize - 1)) * max;
      const x0 = Math.floor(u);
      const x1 = Math.min(max, x0 + 1);
      const fx = u - x0;
      const h00 = src[y0 * srcSize + x0];
      const h10 = src[y0 * srcSize + x1];
      const h01 = src[y1 * srcSize + x0];
      const h11 = src[y1 * srcSize + x1];
      out[y * dstSize + x] = (h00 + (h10 - h00) * fx) * (1 - fy) + (h01 + (h11 - h01) * fx) * fy;
    }
  }
  return out;
}

/**
 * Cesium may ask for a level the Terrarium set does not publish.
 * Sample the level-15 parent and the quadrant this child covers.
 */
export function parentSample(level: number, x: number, y: number, maxLevel = TERRARIUM_MAX_LEVEL): {
  z: number;
  x: number;
  y: number;
  u0: number;
  v0: number;
  u1: number;
  v1: number;
} | null {
  if (level <= maxLevel) return { z: level, x, y, u0: 0, v0: 0, u1: 1, v1: 1 };
  const shift = level - maxLevel;
  const scale = 2 ** shift;
  const px = Math.floor(x / scale);
  const py = Math.floor(y / scale);
  const u0 = (x - px * scale) / scale;
  const v0 = (y - py * scale) / scale;
  return { z: maxLevel, x: px, y: py, u0, v0, u1: u0 + 1 / scale, v1: v0 + 1 / scale };
}

/** Crop a north-up grid to a unit window and resample. */
export function cropHeights(
  src: Float32Array,
  srcSize: number,
  u0: number,
  v0: number,
  u1: number,
  v1: number,
  dstSize: number,
): Float32Array {
  const out = new Float32Array(dstSize * dstSize);
  const max = srcSize - 1;
  for (let y = 0; y < dstSize; y++) {
    const v = v0 + ((v1 - v0) * y) / Math.max(1, dstSize - 1);
    const sy = Math.min(max, Math.max(0, v * max));
    const y0 = Math.floor(sy);
    const y1 = Math.min(max, y0 + 1);
    const fy = sy - y0;
    for (let x = 0; x < dstSize; x++) {
      const u = u0 + ((u1 - u0) * x) / Math.max(1, dstSize - 1);
      const sx = Math.min(max, Math.max(0, u * max));
      const x0 = Math.floor(sx);
      const x1 = Math.min(max, x0 + 1);
      const fx = sx - x0;
      const h00 = src[y0 * srcSize + x0];
      const h10 = src[y0 * srcSize + x1];
      const h01 = src[y1 * srcSize + x0];
      const h11 = src[y1 * srcSize + x1];
      out[y * dstSize + x] = (h00 + (h10 - h00) * fx) * (1 - fy) + (h01 + (h11 - h01) * fx) * fy;
    }
  }
  return out;
}
