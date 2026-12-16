import type { LngLat } from './geo';

/** Northern edge of the array, nudged north so the name sits above the panels. */
export function solarLabelPoint(rings: LngLat[][]): [number, number] | null {
  let best: LngLat | null = null;
  for (const ring of rings) {
    for (const point of ring) {
      if (!best || point[1] > best[1]) best = point;
    }
  }
  if (!best) return null;
  return [best[0], best[1] + 55 / 110540];
}

/** Name drawn above the array. A generic fallback and a repeated MW suffix are skipped. */
export function solarLabelText(name: string, acMw: number | null): string {
  const clean = name.trim();
  if (!clean || clean.toLowerCase() === 'solar array') return '';
  if (acMw && acMw > 0 && !/mw/i.test(clean)) {
    const shown = acMw >= 10 ? String(Math.round(acMw)) : String(Math.round(acMw * 10) / 10);
    return `${clean} ${shown} MW`;
  }
  return clean;
}
