import {
  RULE_OF_THUMB,
  SCREENING_GAL_PER_KWH,
  TEST_FIT_CONFIG,
  type OutputDisplay,
  type RedundancyCode,
} from './assumptions';
import {
  formatOutput,
  resolveScenario,
  type CompatIssue,
  type FitEstimate,
  type ScenarioOutputs,
  type ScenarioResult,
  type ScenarioSelection,
} from './engine';

export { RULE_OF_THUMB, SCREENING_GAL_PER_KWH };
export type { RedundancyCode as Redundancy };

/** Resolved building the map, the report, and saved sites already understand. */
export interface BuildingSpec {
  presetId: string;
  label: string;
  adjusted: boolean;
  itMw: number;
  pue: number;
  /** Land acres. The map square is this area. */
  acres: number;
  airCooled: boolean;
  waterGalPerDay: number;
  redundancy: RedundancyCode;
  archetypeId: string;
  densityId: string;
  coolingId: string;
  gensetId: string;
  voltageId: string;
  phaseId: string;
  climateId: string;
  climateLabel: string;
  choices: Record<string, string>;
  outputs: ScenarioOutputs;
  issues: CompatIssue[];
  blocked: boolean;
  disclaimer: string;
}

export interface MapCallout {
  title: string;
  rows: { label: string; value: string }[];
  blocked: boolean;
  footnote: string;
  banner?: string;
}

export function specFromResult(result: ScenarioResult): BuildingSpec {
  const choice = (id: string) => result.selection.choices[id] ?? '';
  return {
    presetId: result.preset?.id ?? 'custom',
    label: result.label,
    adjusted: result.adjusted,
    itMw: result.selection.itMw,
    pue: result.outputs.pue,
    acres: result.outputs.landAcres,
    airCooled: result.airCooled,
    waterGalPerDay: result.outputs.waterGalPerDay,
    redundancy: result.redundancy,
    archetypeId: result.preset?.id ?? '',
    densityId: choice('density'),
    coolingId: choice('cooling'),
    gensetId: choice('genset'),
    voltageId: choice('voltage'),
    phaseId: choice('phases'),
    climateId: result.climateId,
    climateLabel: result.climateLabel,
    choices: { ...result.selection.choices },
    outputs: result.outputs,
    issues: result.issues,
    blocked: result.blocked,
    disclaimer: result.disclaimer,
  };
}

export function selectionFromSpec(spec: Partial<BuildingSpec> | null | undefined): ScenarioSelection | null {
  if (!spec?.choices || !spec.archetypeId || spec.itMw == null) return null;
  return {
    id: null,
    name: spec.label || spec.archetypeId,
    presetId: spec.archetypeId,
    itMw: spec.itMw,
    choices: { ...spec.choices },
  };
}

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

export function displayRows(surface: 'panel' | 'map'): OutputDisplay[] {
  return TEST_FIT_CONFIG.outputDisplay.filter((row) => row.surfaces.includes(surface));
}

export function formatSpecOutput(row: OutputDisplay, outputs: ScenarioOutputs): string {
  return formatOutput(row, outputs);
}

export function mapCalloutFromSpec(
  spec: BuildingSpec,
  extra?: { line?: string | null; banner?: string | null },
): MapCallout {
  const rows = displayRows('map').map((row) => ({
    label: row.label,
    value: formatSpecOutput(row, spec.outputs),
  }));
  if (extra?.line) rows.push({ label: 'Adequate line', value: extra.line });
  const block = spec.issues.find((issue) => issue.level === 'block');
  return {
    title: `${spec.label} · ${formatMw(spec.itMw)} MW IT`,
    rows,
    blocked: spec.blocked,
    footnote: block ? block.message : spec.disclaimer || RULE_OF_THUMB,
    banner: extra?.banner || undefined,
  };
}

/** Header stand-in so an empty CSV still lists the current columns. */
export function sampleSpec(): BuildingSpec {
  return specFromResult(resolveScenario(
    {
      id: null,
      name: '',
      presetId: TEST_FIT_CONFIG.defaultPresetId,
      itMw: 0,
      choices: {},
    },
    { climateId: TEST_FIT_CONFIG.defaultClimateId },
  ));
}

export const MAP_SHORTCUTS: { id: string; label: string; center: [number, number]; zoom: number }[] = [
  { id: 'frontrange', label: 'Front Range', center: [-104.78, 39.78], zoom: 11 },
  { id: 'nova', label: 'N. Virginia', center: [-77.49, 39.04], zoom: 10 },
  { id: 'dallas', label: 'Dallas', center: [-96.8, 32.78], zoom: 10 },
  { id: 'phoenix', label: 'Phoenix', center: [-112.07, 33.45], zoom: 10 },
  { id: 'columbus', label: 'Columbus', center: [-83.0, 39.96], zoom: 10 },
  { id: 'atlanta', label: 'Atlanta', center: [-84.39, 33.75], zoom: 10 },
];

export type { FitEstimate };
