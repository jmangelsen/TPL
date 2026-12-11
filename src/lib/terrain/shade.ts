import { aspectDegrees, slopePercentFromNeighbors } from './analysis';

const SLOPE_RGBA: { max: number; color: [number, number, number, number] }[] = [
  { max: 2, color: [70, 150, 104, 150] },
  { max: 5, color: [196, 184, 72, 165] },
  { max: 10, color: [214, 146, 48, 175] },
  { max: 15, color: [196, 84, 42, 185] },
  { max: Infinity, color: [150, 36, 52, 195] },
];

function slopeColor(pct: number): [number, number, number, number] {
  for (const stop of SLOPE_RGBA) if (pct < stop.max) return stop.color;
  return SLOPE_RGBA[SLOPE_RGBA.length - 1].color;
}

function aspectColor(deg: number): [number, number, number, number] {
  const h = ((deg % 360) + 360) % 360;
  const x = 1 - Math.abs(((h / 60) % 2) - 1);
  let r = 0, g = 0, b = 0;
  if (h < 60) [r, g, b] = [1, x, 0];
  else if (h < 120) [r, g, b] = [x, 1, 0];
  else if (h < 180) [r, g, b] = [0, 1, x];
  else if (h < 240) [r, g, b] = [0, x, 1];
  else if (h < 300) [r, g, b] = [x, 0, 1];
  else [r, g, b] = [1, 0, x];
  return [Math.round(40 + r * 180), Math.round(40 + g * 180), Math.round(40 + b * 180), 170];
}

/** RGBA slope or aspect image for a north-up elevation grid. Alpha fades to the rim and with pitch. */
export function shadePixels(
  values: number[][],
  cellM: number,
  pitch: number,
  mode: 'slope' | 'aspect',
): Uint8ClampedArray {
  const rows = values.length;
  const cols = values[0]?.length ?? 0;
  const out = new Uint8ClampedArray(rows * cols * 4);
  if (rows < 2 || cols < 2) return out;
  const cx = (cols - 1) / 2;
  const cy = (rows - 1) / 2;
  const reach = Math.hypot(cx, cy) || 1;
  const pitchFade = 1 - Math.max(0, pitch - 48) / 90;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const east = values[r][Math.min(cols - 1, c + 1)];
      const west = values[r][Math.max(0, c - 1)];
      const north = values[Math.max(0, r - 1)][c];
      const south = values[Math.min(rows - 1, r + 1)][c];
      let color: [number, number, number, number] = [0, 0, 0, 0];
      if ([east, west, north, south].every((n) => Number.isFinite(n))) {
        if (mode === 'aspect') {
          const aspect = aspectDegrees(east, west, north, south);
          color = aspect == null ? [120, 120, 120, 70] : aspectColor(aspect);
        } else {
          color = slopeColor(slopePercentFromNeighbors(east, west, north, south, cellM));
        }
      }
      const dist = Math.hypot(c - cx, r - cy) / reach;
      const edge = dist <= 0.5 ? 1 : dist >= 1 ? 0 : 1 - (dist - 0.5) / 0.5;
      const i = (r * cols + c) * 4;
      out[i] = color[0];
      out[i + 1] = color[1];
      out[i + 2] = color[2];
      out[i + 3] = Math.round(color[3] * 0.4 * edge * edge * pitchFade);
    }
  }
  return out;
}
