/**
 * Landmark for a campus when the 3D halls are hidden.
 * A building with roof monitors, not the diamond used for the rest of the data-center layer.
 */
export function campusLandmarkIcon(size = 64): { width: number; height: number; data: Uint8Array } {
  const data = new Uint8Array(size * size * 4);
  const put = (x: number, y: number, a: number) => {
    if (x < 0 || y < 0 || x >= size || y >= size || a <= 0) return;
    const i = (y * size + x) * 4;
    data[i] = 255;
    data[i + 1] = 255;
    data[i + 2] = 255;
    data[i + 3] = Math.max(data[i + 3], Math.round(Math.min(1, a) * 255));
  };
  const fillRect = (x0: number, y0: number, x1: number, y1: number) => {
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) put(x, y, 1);
    }
  };
  const s = size / 64;
  const px = (n: number) => Math.round(n * s);
  // Body.
  fillRect(px(14), px(26), px(50), px(54));
  // Three roof monitors — the part that is not a diamond.
  fillRect(px(16), px(14), px(24), px(26));
  fillRect(px(28), px(10), px(36), px(26));
  fillRect(px(40), px(14), px(48), px(26));
  // Door, knocked out so the glyph reads as a building at small sizes.
  for (let y = px(40); y <= px(54); y++) {
    for (let x = px(29); x <= px(35); x++) {
      const i = (y * size + x) * 4;
      data[i + 3] = 0;
    }
  }
  return { width: size, height: size, data };
}

export const DC3D_MARKER_IMAGE = 'dc3d-landmark';
