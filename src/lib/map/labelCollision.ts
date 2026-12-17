/**
 * One screen-space collision pass for every label we place ourselves.
 * A label whose box would cross the viewport edge is dropped, so a glyph
 * cannot render as a clipped fragment. Higher-priority rows are passed first.
 */

export interface ScreenBox {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

const CHAR_PX = 0.62;

export function labelBox(x: number, y: number, text: string, sizePx = 13): ScreenBox {
  const width = Math.max(36, text.length * sizePx * CHAR_PX) + 22;
  const height = sizePx + 20;
  return {
    left: x - width / 2,
    right: x + width / 2,
    top: y - height / 2,
    bottom: y + height / 2,
  };
}

export function fullyInside(box: ScreenBox, width: number, height: number, margin = 8): boolean {
  return box.left >= margin && box.top >= margin && box.right <= width - margin && box.bottom <= height - margin;
}

export function boxesOverlap(a: ScreenBox, b: ScreenBox): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

export interface ScreenLabel {
  text: string;
  x: number;
  y: number;
  sizePx?: number;
}

/** Keep the first row when two boxes overlap, and drop anything not fully on screen. */
export function keepVisibleLabels<T extends ScreenLabel>(
  rows: readonly T[],
  width: number,
  height: number,
  blocked: readonly ScreenBox[] = [],
  margin = 8,
): T[] {
  const placed: ScreenBox[] = [...blocked];
  const kept: T[] = [];
  for (const row of rows) {
    const box = labelBox(row.x, row.y, row.text, row.sizePx ?? 13);
    if (!fullyInside(box, width, height, margin)) continue;
    if (placed.some((other) => boxesOverlap(box, other))) continue;
    placed.push(box);
    kept.push(row);
  }
  return kept;
}

let placeBoxes: ScreenBox[] = [];
let peakBoxes: ScreenBox[] = [];

export function setPlaceLabelBoxes(boxes: readonly ScreenBox[]): void {
  placeBoxes = [...boxes];
}

export function setPeakLabelBoxes(boxes: readonly ScreenBox[]): void {
  peakBoxes = [...boxes];
}

export function placeLabelBoxes(): readonly ScreenBox[] {
  return placeBoxes;
}

/** Place notes and peak labels already claimed this frame. Street names yield to both. */
export function reservedLabels(): ScreenBox[] {
  return [...placeBoxes, ...peakBoxes];
}

export interface RenderedSymbol {
  text: string;
  lng: number;
  lat: number;
}

/** Anchor of a rendered symbol. Line labels use the middle vertex. */
export function symbolAnchor(geometry: { type?: string; coordinates?: unknown } | null | undefined): [number, number] | null {
  if (!geometry) return null;
  if (geometry.type === 'Point' && Array.isArray(geometry.coordinates)) {
    const point = geometry.coordinates as number[];
    return Number.isFinite(point[0]) && Number.isFinite(point[1]) ? [point[0], point[1]] : null;
  }
  if (geometry.type === 'LineString' && Array.isArray(geometry.coordinates)) {
    const line = geometry.coordinates as number[][];
    const mid = line[Math.floor(line.length / 2)];
    return mid && Number.isFinite(mid[0]) && Number.isFinite(mid[1]) ? [mid[0], mid[1]] : null;
  }
  return null;
}

export function symbolText(properties: Record<string, unknown> | null | undefined): string {
  if (!properties) return '';
  const text = properties.text ?? properties.name ?? properties.ref;
  if (typeof text === 'string' && text.trim()) {
    const cut = text.indexOf(';');
    return (cut >= 0 ? text.slice(0, cut) : text).trim();
  }
  const voltage = Number(properties.VOLTAGE ?? properties.voltage);
  if (Number.isFinite(voltage) && voltage > 0) return `${Math.round(voltage)} kV`;
  return '';
}
