/** Screening water factor: 0.35 gal per IT kWh. A placeholder, not a measured WUE. */
export const SCREENING_GAL_PER_KWH = 0.35;

export type Redundancy = 'N' | 'N+1' | '2N';

export interface BuildingSpec {
  presetId: string;
  label: string;
  itMw: number;
  pue: number;
  acres: number;
  airCooled: boolean;
  waterGalPerDay: number;
  redundancy: Redundancy;
}

const PRESET_BASE: Omit<BuildingSpec, 'waterGalPerDay'>[] = [
  { presetId: '20', label: '20 MW', itMw: 20, pue: 1.35, acres: 12, airCooled: false, redundancy: 'N+1' },
  { presetId: '50', label: '50 MW', itMw: 50, pue: 1.3, acres: 30, airCooled: false, redundancy: 'N+1' },
  { presetId: '100', label: '100 MW', itMw: 100, pue: 1.25, acres: 70, airCooled: false, redundancy: 'N+1' },
  { presetId: '300', label: '300 MW hyperscale campus', itMw: 300, pue: 1.2, acres: 220, airCooled: false, redundancy: '2N' },
];

export const PRESETS: BuildingSpec[] = PRESET_BASE.map((preset) => ({
  ...preset,
  waterGalPerDay: defaultWaterGalPerDay(preset.itMw, preset.airCooled),
}));

export function defaultWaterGalPerDay(itMw: number, airCooled: boolean): number {
  if (airCooled) return 0;
  const mw = Number.isFinite(itMw) ? Math.max(0, itMw) : 0;
  return Math.round(mw * 1000 * 24 * SCREENING_GAL_PER_KWH);
}

export function gridMw(spec: Pick<BuildingSpec, 'itMw' | 'pue'>): number {
  const it = Number.isFinite(spec.itMw) ? spec.itMw : 0;
  const pue = Number.isFinite(spec.pue) ? spec.pue : 0;
  return Math.round(it * pue * 10) / 10;
}

export function formatMw(n: number): string {
  if (!Number.isFinite(n)) return '—';
  const rounded = Math.round(n * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

export function formatGallons(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0';
  return Math.round(n).toLocaleString('en-US');
}

export function clampSpecNumber(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

export const MAP_SHORTCUTS: { id: string; label: string; center: [number, number]; zoom: number }[] = [
  { id: 'nova', label: 'N. Virginia', center: [-77.49, 39.04], zoom: 10 },
  { id: 'dallas', label: 'Dallas', center: [-96.8, 32.78], zoom: 10 },
  { id: 'phoenix', label: 'Phoenix', center: [-112.07, 33.45], zoom: 10 },
  { id: 'columbus', label: 'Columbus', center: [-83.0, 39.96], zoom: 10 },
  { id: 'atlanta', label: 'Atlanta', center: [-84.39, 33.75], zoom: 10 },
];
