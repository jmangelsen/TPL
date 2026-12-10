/**
 * Parametric test-fit resolver.
 *
 * resolveScenario is pure: a selection plus a site context plus a config
 * become outputs. Archetypes are presets in the config, not branches here.
 *
 * Extension points, deliberately unwired in the UI:
 * - Saved presets: persist ScenarioSelection (JSON). Re-resolve on load so
 *   later edits to assumptions.ts flow through. Do not persist derived outputs
 *   as the source of truth. Placed-site snapshots in local storage are separate.
 * - Side-by-side schemes: compareScenarios(selections, context). Same climate,
 *   independent selections. No compare UI is built on this yet.
 * - Parcel massing: read ScenarioResult.massing (building and site squares in
 *   feet, phase split, rack count). A future module takes ParcelMassingRequest
 *   and tests that square against a parcel ring. It should not re-derive PUE,
 *   WUE, gensets, or substation size.
 * - Another catalog: pass a TestFitConfig through the config argument. The
 *   default is TEST_FIT_CONFIG.
 */

import {
  REDUNDANCY_CODES,
  TEST_FIT_CONFIG,
  voltageRuleForGridMw,
  type ClimateId,
  type CompatRule,
  type Cond,
  type Expr,
  type FormulaDef,
  type OutputDisplay,
  type PresetDef,
  type RedundancyCode,
  type TestFitConfig,
} from './assumptions';

export interface ScenarioSelection {
  /** Stable id for a future saved-preset library. Null on an unsaved draft. */
  id: string | null;
  name: string;
  /** Preset this draft started from. Null when it was never a preset. */
  presetId: string | null;
  itMw: number;
  /** Component id → option id. Keys match TestFitConfig.components[].id. */
  choices: Record<string, string>;
}

export interface ScenarioContext {
  /** When set, this wins over the coordinate guess. */
  climateId?: ClimateId | string;
  center?: [number, number] | null;
}

export const OUTPUT_IDS = [
  'itKw',
  'pue',
  'gridMw',
  'wueGalPerKwh',
  'waterGalPerDay',
  'racks',
  'buildingSqft',
  'buildingAcres',
  'adequateKv',
  'withinMiles',
  'selectedKv',
  'gensetUnitMw',
  'gensetNeeded',
  'gensetCount',
  'substationAcres',
  'substationMva',
  'landAcres',
  'phases',
  'itMwPerPhase',
  'siteSideFt',
  'buildingSideFt',
] as const;

export type OutputId = (typeof OUTPUT_IDS)[number];
export type ScenarioOutputs = Record<OutputId, number>;

/** Inputs a future parcel-massing module needs. Geometry stays outside this engine. */
export interface MassingHint {
  buildingSqft: number;
  buildingAcres: number;
  landAcres: number;
  phases: number;
  itMwPerPhase: number;
  racks: number;
  /** Square site side, feet. The map draws this area as the footprint today. */
  siteSideFt: number;
  buildingSideFt: number;
}

export interface ParcelMassingRequest {
  /** Lon/lat ring. The future massing module owns the geometry test. */
  parcelRing: [number, number][];
  massing: MassingHint;
}

export interface CompatIssue {
  id: string;
  level: 'block' | 'warn';
  message: string;
}

export interface ResolvedChoice {
  componentId: string;
  componentLabel: string;
  optionId: string;
  optionLabel: string;
}

export interface ScenarioResult {
  selection: ScenarioSelection;
  preset: PresetDef | null;
  adjusted: boolean;
  label: string;
  climateId: ClimateId;
  climateLabel: string;
  choices: ResolvedChoice[];
  outputs: ScenarioOutputs;
  massing: MassingHint;
  issues: CompatIssue[];
  blocked: boolean;
  redundancy: RedundancyCode;
  airCooled: boolean;
  disclaimer: string;
}

export interface FitLine {
  miles: number;
  voltageKv: number | null;
}

export interface PresetFit {
  presetId: string;
  label: string;
  summary: string;
  pue: number;
  /** IT MW the voltage cap can carry at this preset’s PUE. */
  maxItMw: number;
  defaultItMw: number;
  defaultGridMw: number;
  defaultFits: boolean;
}

export interface FitEstimate {
  disclaimer: string;
  maxGridMw: number;
  capped: boolean;
  limitingFactor: string;
  adequateKv: number | null;
  withinMiles: number | null;
  nearestMiles: number | null;
  presets: PresetFit[];
  /** Preset whose PUE turns the cap into the most IT MW. */
  largestItPresetId: string | null;
  /** Highest default IT among presets whose default grid MW fits the cap. */
  largestDefaultPresetId: string | null;
  /** Filled by applyFit. Empty until then. */
  appliedNote: string;
}

export interface AssumptionRow {
  group: string;
  name: string;
  value: string;
}

interface EvalCtx {
  config: TestFitConfig;
  selection: ScenarioSelection;
  climateId: ClimateId;
  scope: Record<string, number>;
  preset: PresetDef | null;
}

const checked = new WeakSet<TestFitConfig>();

export function climateFromLonLat(lon: number, lat: number, config: TestFitConfig = TEST_FIT_CONFIG): ClimateId {
  for (const climate of config.climates) {
    for (const box of climate.boxes) {
      if (lon >= box.west && lon <= box.east && lat >= box.south && lat <= box.north) return climate.id;
    }
  }
  return config.defaultClimateId;
}

export function resolveClimateId(context: ScenarioContext, config: TestFitConfig = TEST_FIT_CONFIG): ClimateId {
  if (context.climateId && config.climates.some((climate) => climate.id === context.climateId)) {
    return context.climateId as ClimateId;
  }
  if (context.center) return climateFromLonLat(context.center[0], context.center[1], config);
  return config.defaultClimateId;
}

export function selectionFromPreset(presetId: string, itMw?: number, config: TestFitConfig = TEST_FIT_CONFIG): ScenarioSelection {
  const preset = requirePreset(config, presetId);
  return {
    id: null,
    name: preset.label,
    presetId: preset.id,
    itMw: itMw ?? preset.itMw,
    choices: { ...preset.choices },
  };
}

export function sameSelection(a: ScenarioSelection, b: ScenarioSelection): boolean {
  if (a.presetId !== b.presetId || a.itMw !== b.itMw) return false;
  const keys = new Set([...Object.keys(a.choices), ...Object.keys(b.choices)]);
  for (const key of keys) {
    if (a.choices[key] !== b.choices[key]) return false;
  }
  return true;
}

export function resolveScenario(
  selection: ScenarioSelection,
  context: ScenarioContext = {},
  config: TestFitConfig = TEST_FIT_CONFIG,
): ScenarioResult {
  assertTestFitConfig(config);
  const climateId = resolveClimateId(context, config);
  const climate = config.climates.find((row) => row.id === climateId) ?? config.climates[config.climates.length - 1];
  const { selection: normalized, preset, repairs } = normalizeSelection(selection, config);
  const ctx: EvalCtx = { config, selection: normalized, climateId, scope: { itMw: normalized.itMw }, preset };
  for (const formula of config.formulas) {
    ctx.scope[formula.id] = evalExpr(formula.expr, ctx);
  }
  const outputs = outputsFromScope(ctx.scope);
  const issues = [...repairs, ...config.rules.filter((rule) => evalCond(rule.when, ctx)).map(issueFromRule)];
  const redundancy = redundancyCode(ctx);
  const airCooled = optionParam(ctx, 'cooling', 'airCooled') === 1;
  const adjusted = preset
    ? config.components.some((component) => normalized.choices[component.id] !== preset.choices[component.id])
    : true;
  const label = preset ? (adjusted ? `${preset.label} · adjusted` : preset.label) : normalized.name || 'Custom';
  return {
    selection: { ...normalized, name: label },
    preset,
    adjusted,
    label,
    climateId,
    climateLabel: climate.label,
    choices: config.components.map((component) => {
      const option = component.options.find((row) => row.id === normalized.choices[component.id]);
      return {
        componentId: component.id,
        componentLabel: component.label,
        optionId: option?.id ?? '',
        optionLabel: option?.label ?? '',
      };
    }),
    outputs,
    massing: {
      buildingSqft: outputs.buildingSqft,
      buildingAcres: outputs.buildingAcres,
      landAcres: outputs.landAcres,
      phases: outputs.phases,
      itMwPerPhase: outputs.itMwPerPhase,
      racks: outputs.racks,
      siteSideFt: outputs.siteSideFt,
      buildingSideFt: outputs.buildingSideFt,
    },
    issues,
    blocked: issues.some((issue) => issue.level === 'block'),
    redundancy,
    airCooled,
    disclaimer: config.disclaimer,
  };
}

export function compareScenarios(
  selections: ScenarioSelection[],
  context: ScenarioContext = {},
  config: TestFitConfig = TEST_FIT_CONFIG,
): ScenarioResult[] {
  return selections.map((selection) => resolveScenario(selection, context, config));
}

export function whatFits(
  lines: FitLine[],
  context: ScenarioContext = {},
  config: TestFitConfig = TEST_FIT_CONFIG,
): FitEstimate {
  assertTestFitConfig(config);
  const climateId = resolveClimateId(context, config);
  const rules = config.voltageScreen;
  let matchedIndex = -1;
  let matchedMiles: number | null = null;
  rules.forEach((rule, index) => {
    const nearest = nearestAtOrAbove(lines, rule.minKv);
    if (nearest != null && nearest <= rule.withinMiles) {
      matchedIndex = index;
      matchedMiles = nearest;
    }
  });

  let maxGridMw = 0;
  let capped = false;
  let adequateKv: number | null = null;
  let withinMiles: number | null = null;
  let nearestMiles: number | null = null;
  let limitingFactor: string;

  if (matchedIndex < 0) {
    const first = rules[0];
    limitingFactor = first
      ? `No transmission line at or above ${first.minKv} kV sits inside its screen window (${first.withinMiles} miles for up to ${first.maxGridMw} MW grid). That voltage is the limit.`
      : 'No voltage screen is configured, so nothing fits.';
  } else {
    const matched = rules[matchedIndex];
    adequateKv = matched.minKv;
    withinMiles = matched.withinMiles;
    nearestMiles = round1(matchedMiles ?? 0);
    const next = rules[matchedIndex + 1];
    if (!Number.isFinite(matched.maxGridMw)) {
      maxGridMw = config.constants.reverseGridMwCap;
      capped = true;
      limitingFactor = `A ${matched.minKv} kV or higher line is ${nearestMiles} mi away, inside the ${matched.withinMiles} mi screen. That band has no upper MW, so the estimate stops at ${maxGridMw} MW grid. The cap is the limit.`;
    } else {
      maxGridMw = matched.maxGridMw;
      let nextNote = '';
      if (next) {
        const nextMiles = nearestAtOrAbove(lines, next.minKv);
        const nextCap = Number.isFinite(next.maxGridMw) ? `${next.maxGridMw} MW grid` : 'the open top band';
        nextNote = nextMiles == null
          ? ` No ${next.minKv} kV or higher line was in the lines passed to the estimate.`
          : ` The next band, ${next.minKv} kV within ${next.withinMiles} mi (${nextCap}), is not met: nearest is ${round1(nextMiles)} mi.`;
      }
      limitingFactor = `A ${matched.minKv} kV or higher line at ${nearestMiles} mi is inside the ${matched.withinMiles} mi screen, which allows up to ${matched.maxGridMw} MW grid. That voltage window is the limit.${nextNote}`;
    }
  }

  const presets = config.presets.map((preset) => {
    const atDefault = resolveScenario(selectionFromPreset(preset.id, preset.itMw, config), { climateId }, config);
    const maxItMw = maxGridMw > 0 ? round1(maxGridMw / atDefault.outputs.pue) : 0;
    return {
      presetId: preset.id,
      label: preset.label,
      summary: preset.summary,
      pue: atDefault.outputs.pue,
      maxItMw,
      defaultItMw: preset.itMw,
      defaultGridMw: atDefault.outputs.gridMw,
      defaultFits: maxGridMw > 0 && atDefault.outputs.gridMw <= maxGridMw + 1e-6,
    };
  });

  let largestIt: PresetFit | null = null;
  let largestDefault: PresetFit | null = null;
  for (const row of presets) {
    if (!largestIt || row.maxItMw > largestIt.maxItMw) largestIt = row;
    if (row.defaultFits && (!largestDefault || row.defaultItMw > largestDefault.defaultItMw)) largestDefault = row;
  }

  return {
    disclaimer: config.disclaimer,
    maxGridMw,
    capped,
    limitingFactor,
    adequateKv,
    withinMiles,
    nearestMiles,
    presets,
    largestItPresetId: maxGridMw > 0 ? largestIt?.presetId ?? null : null,
    largestDefaultPresetId: largestDefault?.presetId ?? null,
    appliedNote: '',
  };
}

export function applyFit(
  fit: FitEstimate,
  config: TestFitConfig = TEST_FIT_CONFIG,
): { fit: FitEstimate; selection: ScenarioSelection | null } {
  if (fit.largestDefaultPresetId) {
    const preset = requirePreset(config, fit.largestDefaultPresetId);
    const selection = selectionFromPreset(preset.id, preset.itMw, config);
    return {
      selection,
      fit: {
        ...fit,
        appliedNote: `Applied ${preset.label} at its ${preset.itMw} MW IT default, the largest preset whose default fits under ${fit.maxGridMw} MW grid.`,
      },
    };
  }
  if (fit.largestItPresetId) {
    const row = fit.presets.find((preset) => preset.presetId === fit.largestItPresetId);
    if (row && row.maxItMw > 0) {
      return {
        selection: selectionFromPreset(row.presetId, row.maxItMw, config),
        fit: {
          ...fit,
          appliedNote: `No default preset fits under ${fit.maxGridMw} MW grid. Applied ${row.label} scaled to ${row.maxItMw} MW IT.`,
        },
      };
    }
  }
  return {
    selection: null,
    fit: {
      ...fit,
      appliedNote: 'Nothing in the catalog screens onto this voltage. No preset was applied.',
    },
  };
}

export function assumptionRows(config: TestFitConfig = TEST_FIT_CONFIG): AssumptionRow[] {
  const rows: AssumptionRow[] = [];
  for (const rule of config.voltageScreen) {
    const cap = Number.isFinite(rule.maxGridMw) ? `up to ${rule.maxGridMw} MW grid` : 'open top band';
    rows.push({
      group: 'Voltage screen',
      name: `${rule.minKv} kV`,
      value: `${cap}, within ${rule.withinMiles} mi`,
    });
  }
  const cooling = config.components.find((component) => component.id === 'cooling');
  for (const option of cooling?.options ?? []) {
    for (const climate of config.climates) {
      const pue = option.byClimate?.pueByClimate?.[climate.id];
      const wue = option.byClimate?.wueByClimate?.[climate.id];
      rows.push({
        group: 'PUE',
        name: `${option.label} · ${climate.label}`,
        value: pue == null ? '—' : String(pue),
      });
      rows.push({
        group: 'WUE (gal/IT kWh)',
        name: `${option.label} · ${climate.label}`,
        value: wue == null ? '—' : String(wue),
      });
    }
  }
  const density = config.components.find((component) => component.id === 'density');
  for (const option of density?.options ?? []) {
    rows.push({
      group: 'Density',
      name: option.label,
      value: `${option.params?.kwPerRack} kW/rack · ${option.params?.whiteSpaceSqftPerRack} sq ft white space · ${option.params?.landAcresPerItMw} ac/IT MW`,
    });
  }
  for (const option of cooling?.options ?? []) {
    rows.push({
      group: 'Cooling factors',
      name: option.label,
      value: `gross-up ${option.params?.buildingGrossUp} · land factor ${option.params?.landFactor}`,
    });
  }
  for (const [kv, acres] of Object.entries(config.tables.substationAcresByKv ?? {})) {
    rows.push({ group: 'Substation pad', name: `${kv} kV`, value: `${acres} acres` });
  }
  rows.push({
    group: 'Substation MVA',
    name: 'Nameplate',
    value: `grid MW × ${config.constants.substationMargin} / ${config.constants.powerFactor} power factor`,
  });
  rows.push({
    group: 'Generation',
    name: 'Block size and pad',
    value: `${config.constants.gensetBlockSize} units per block · ${config.constants.gensetPadAcres} acres per unit`,
  });
  rows.push({
    group: 'Reverse mode',
    name: 'Open-band cap',
    value: `${config.constants.reverseGridMwCap} MW grid when 500 kV is inside its window`,
  });
  for (const preset of config.presets) {
    rows.push({
      group: 'Preset',
      name: preset.label,
      value: `${preset.itMw} MW IT default · usual ${preset.itMwMin}–${preset.itMwMax} · ${preset.summary}`,
    });
  }
  return rows;
}

export function formatOutput(row: OutputDisplay, outputs: ScenarioOutputs): string {
  const value = outputs[row.id as OutputId];
  if (row.format === 'mw') return `${trimNumber(value, 1)} MW`;
  if (row.format === 'pue') return trimNumber(value, 2);
  if (row.format === 'gal') return `${Math.round(value).toLocaleString('en-US')} gal/day`;
  if (row.format === 'wue') return `${trimNumber(value, 3)} gal/IT kWh`;
  if (row.format === 'sqft') return `${Math.round(value).toLocaleString('en-US')} sq ft`;
  if (row.format === 'acres') return `${trimNumber(value, 1)} acres`;
  if (row.format === 'gensets') return `${Math.round(outputs.gensetCount)} × ${trimNumber(outputs.gensetUnitMw, 1)} MW`;
  if (row.format === 'phases') return `${Math.round(outputs.phases)} × ${trimNumber(outputs.itMwPerPhase, 1)} MW IT`;
  if (row.format === 'substation') return `${trimNumber(outputs.substationMva, 1)} MVA · ${Math.round(outputs.selectedKv)} kV`;
  return String(value);
}

function trimNumber(value: number, digits: number): string {
  if (!Number.isFinite(value)) return '—';
  const rounded = Math.round(value * 10 ** digits) / 10 ** digits;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(digits);
}

function outputsFromScope(scope: Record<string, number>): ScenarioOutputs {
  const outputs = {} as ScenarioOutputs;
  for (const id of OUTPUT_IDS) {
    const value = scope[id];
    if (!Number.isFinite(value)) throw new Error(`Formula ${id} did not produce a finite number`);
    outputs[id] = value;
  }
  return outputs;
}

function normalizeSelection(selection: ScenarioSelection, config: TestFitConfig): {
  selection: ScenarioSelection;
  preset: PresetDef | null;
  repairs: CompatIssue[];
} {
  const preset = config.presets.find((row) => row.id === selection.presetId) ?? null;
  const choices: Record<string, string> = {};
  const repairs: CompatIssue[] = [];
  for (const component of config.components) {
    const requested = selection.choices?.[component.id];
    const fallback = preset?.choices[component.id] ?? component.options[0]?.id ?? '';
    const match = component.options.find((option) => option.id === requested);
    if (requested && !match) {
      const fallbackLabel = component.options.find((option) => option.id === fallback)?.label ?? fallback;
      repairs.push({
        id: `repair-${component.id}`,
        level: 'warn',
        message: `${component.label} choice “${requested}” is not in the catalog. Substituted ${fallbackLabel}.`,
      });
    }
    choices[component.id] = match ? match.id : fallback;
  }
  const limits = config.limits.itMw;
  const raw = Number(selection.itMw);
  const itMw = Number.isFinite(raw)
    ? Math.min(limits.max, Math.max(limits.min, raw))
    : preset?.itMw ?? limits.min;
  return {
    preset,
    repairs,
    selection: {
      id: selection.id ?? null,
      name: selection.name || preset?.label || 'Custom',
      presetId: preset?.id ?? null,
      itMw,
      choices,
    },
  };
}

function issueFromRule(rule: CompatRule): CompatIssue {
  return { id: rule.id, level: rule.level, message: rule.message };
}

function requirePreset(config: TestFitConfig, presetId: string): PresetDef {
  const preset = config.presets.find((row) => row.id === presetId);
  if (!preset) throw new Error(`Unknown test-fit preset ${presetId}`);
  return preset;
}

function redundancyCode(ctx: EvalCtx): RedundancyCode {
  const option = selectedOption(ctx, 'redundancy');
  const code = option.tags?.screen;
  if (!code || !REDUNDANCY_CODES.includes(code)) {
    throw new Error(`Redundancy option ${option.id} is missing a screen tag`);
  }
  return code;
}

function selectedOption(ctx: EvalCtx, componentId: string) {
  const component = ctx.config.components.find((row) => row.id === componentId);
  if (!component) throw new Error(`Unknown component ${componentId}`);
  const option = component.options.find((row) => row.id === ctx.selection.choices[componentId]);
  if (!option) throw new Error(`Unknown choice ${componentId}=${ctx.selection.choices[componentId]}`);
  return option;
}

function optionParam(ctx: EvalCtx, componentId: string, field: string): number {
  const option = selectedOption(ctx, componentId);
  const value = option.params?.[field];
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`Option ${componentId}/${option.id} is missing numeric param ${field}`);
  }
  return value;
}

function evalExpr(expr: Expr, ctx: EvalCtx): number {
  switch (expr.op) {
    case 'num':
      return expr.value;
    case 'const': {
      const value = ctx.config.constants[expr.id];
      if (typeof value !== 'number') throw new Error(`Missing constant ${expr.id}`);
      return value;
    }
    case 'ref': {
      if (!Object.prototype.hasOwnProperty.call(ctx.scope, expr.id)) {
        throw new Error(`Formula ref ${expr.id} is used before it is defined`);
      }
      return ctx.scope[expr.id];
    }
    case 'param':
      return optionParam(ctx, expr.component, expr.field);
    case 'byClimate': {
      const option = selectedOption(ctx, expr.component);
      const value = option.byClimate?.[expr.field]?.[ctx.climateId];
      if (typeof value !== 'number') {
        throw new Error(`Option ${expr.component}/${option.id} has no ${expr.field} for ${ctx.climateId}`);
      }
      return value;
    }
    case 'preset': {
      if (!ctx.preset) return Number.NaN;
      return expr.field === 'itMwMin' ? ctx.preset.itMwMin : ctx.preset.itMwMax;
    }
    case 'add':
      return expr.args.reduce((sum, arg) => sum + evalExpr(arg, ctx), 0);
    case 'mul':
      return expr.args.reduce((product, arg) => product * evalExpr(arg, ctx), 1);
    case 'div': {
      const denominator = evalExpr(expr.args[1], ctx);
      if (denominator === 0) throw new Error('Formula divided by zero');
      return evalExpr(expr.args[0], ctx) / denominator;
    }
    case 'max':
      return Math.max(...expr.args.map((arg) => evalExpr(arg, ctx)));
    case 'min':
      return Math.min(...expr.args.map((arg) => evalExpr(arg, ctx)));
    case 'ceil':
      return Math.ceil(evalExpr(expr.arg, ctx) - 1e-9);
    case 'sqrt': {
      const value = evalExpr(expr.arg, ctx);
      if (value < 0) throw new Error('Formula square root of a negative number');
      return Math.sqrt(value);
    }
    case 'round': {
      const places = 10 ** expr.digits;
      return Math.round(evalExpr(expr.arg, ctx) * places) / places;
    }
    case 'lookup': {
      const table = ctx.config.tables[expr.table];
      if (!table) throw new Error(`Missing table ${expr.table}`);
      const key = String(Math.round(evalExpr(expr.key, ctx)));
      const value = table[key];
      if (typeof value !== 'number') throw new Error(`Table ${expr.table} has no ${key}`);
      return value;
    }
    case 'screen':
      return voltageRuleForGridMw(evalExpr(expr.gridMw, ctx), ctx.config.voltageScreen)[expr.field];
    case 'if':
      return evalCond(expr.cond, ctx) ? evalExpr(expr.then, ctx) : evalExpr(expr.otherwise, ctx);
    case 'switchChoice': {
      const choice = ctx.selection.choices[expr.component];
      const branch = expr.cases[choice];
      if (!branch) throw new Error(`No formula case for ${expr.component}=${choice}`);
      return evalExpr(branch, ctx);
    }
    default: {
      const never: never = expr;
      throw new Error(`Unknown formula ${JSON.stringify(never)}`);
    }
  }
}

function evalCond(cond: Cond, ctx: EvalCtx): boolean {
  switch (cond.op) {
    case 'lte':
    case 'lt':
    case 'gt':
    case 'gte':
    case 'eq': {
      const left = evalExpr(cond.left, ctx);
      const right = evalExpr(cond.right, ctx);
      if (!Number.isFinite(left) || !Number.isFinite(right)) return false;
      if (cond.op === 'lte') return left <= right;
      if (cond.op === 'lt') return left < right;
      if (cond.op === 'gt') return left > right;
      if (cond.op === 'gte') return left >= right;
      return left === right;
    }
    case 'choiceIn':
      return cond.options.includes(ctx.selection.choices[cond.component]);
    case 'climateIn':
      return cond.climates.includes(ctx.climateId);
    case 'all':
      return cond.args.every((arg) => evalCond(arg, ctx));
    case 'any':
      return cond.args.some((arg) => evalCond(arg, ctx));
    case 'not':
      return !evalCond(cond.arg, ctx);
    default: {
      const never: never = cond;
      throw new Error(`Unknown rule ${JSON.stringify(never)}`);
    }
  }
}

function nearestAtOrAbove(lines: FitLine[], minKv: number): number | null {
  let best: number | null = null;
  for (const line of lines) {
    if (line.voltageKv == null || line.voltageKv < minKv) continue;
    if (best == null || line.miles < best) best = line.miles;
  }
  return best;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

export function assertTestFitConfig(config: TestFitConfig): void {
  if (checked.has(config)) return;
  const componentIds = new Set<string>();
  for (const component of config.components) {
    if (componentIds.has(component.id)) throw new Error(`Duplicate component ${component.id}`);
    componentIds.add(component.id);
    const optionIds = new Set<string>();
    for (const option of component.options) {
      if (optionIds.has(option.id)) throw new Error(`Duplicate option ${component.id}/${option.id}`);
      optionIds.add(option.id);
    }
    if (component.options.length === 0) throw new Error(`Component ${component.id} has no options`);
  }
  const presetIds = new Set<string>();
  for (const preset of config.presets) {
    if (presetIds.has(preset.id)) throw new Error(`Duplicate preset ${preset.id}`);
    presetIds.add(preset.id);
    for (const component of config.components) {
      const choice = preset.choices[component.id];
      if (!component.options.some((option) => option.id === choice)) {
        throw new Error(`Preset ${preset.id} choice ${component.id}=${choice} is not an option`);
      }
    }
  }
  if (!presetIds.has(config.defaultPresetId)) throw new Error(`Unknown default preset ${config.defaultPresetId}`);
  const formulaIds = new Set<string>();
  for (const formula of config.formulas) {
    if (formulaIds.has(formula.id)) throw new Error(`Duplicate formula ${formula.id}`);
    formulaIds.add(formula.id);
  }
  for (const id of OUTPUT_IDS) {
    if (!formulaIds.has(id)) throw new Error(`Missing formula ${id}`);
  }
  const climateIds = new Set(config.climates.map((climate) => climate.id));
  if (!climateIds.has(config.defaultClimateId)) throw new Error('Default climate is not in the catalog');
  walkFormulas(config.formulas, (expr) => {
    if (expr.op === 'param') requireParam(config, expr.component, expr.field);
    if (expr.op === 'byClimate') requireClimateField(config, expr.component, expr.field, climateIds);
    if (expr.op === 'const' && typeof config.constants[expr.id] !== 'number') {
      throw new Error(`Formula constant ${expr.id} is missing`);
    }
    if (expr.op === 'lookup' && !config.tables[expr.table]) throw new Error(`Formula table ${expr.table} is missing`);
  });
  checked.add(config);
}

function requireParam(config: TestFitConfig, componentId: string, field: string) {
  const component = config.components.find((row) => row.id === componentId);
  if (!component) throw new Error(`Formula param on unknown component ${componentId}`);
  for (const option of component.options) {
    if (typeof option.params?.[field] !== 'number') {
      throw new Error(`Option ${componentId}/${option.id} is missing param ${field}`);
    }
  }
}

function requireClimateField(config: TestFitConfig, componentId: string, field: string, climateIds: Set<string>) {
  const component = config.components.find((row) => row.id === componentId);
  if (!component) throw new Error(`Formula climate lookup on unknown component ${componentId}`);
  for (const option of component.options) {
    const table = option.byClimate?.[field];
    for (const climateId of climateIds) {
      if (typeof table?.[climateId as ClimateId] !== 'number') {
        throw new Error(`Option ${componentId}/${option.id} is missing ${field}.${climateId}`);
      }
    }
  }
}

function walkFormulas(formulas: FormulaDef[], visit: (expr: Expr) => void) {
  const walkExpr = (expr: Expr) => {
    visit(expr);
    if (expr.op === 'add' || expr.op === 'mul' || expr.op === 'max' || expr.op === 'min') expr.args.forEach(walkExpr);
    if (expr.op === 'div') expr.args.forEach(walkExpr);
    if (expr.op === 'ceil' || expr.op === 'sqrt') walkExpr(expr.arg);
    if (expr.op === 'round') walkExpr(expr.arg);
    if (expr.op === 'lookup') walkExpr(expr.key);
    if (expr.op === 'screen') walkExpr(expr.gridMw);
    if (expr.op === 'if') {
      walkCond(expr.cond);
      walkExpr(expr.then);
      walkExpr(expr.otherwise);
    }
    if (expr.op === 'switchChoice') Object.values(expr.cases).forEach(walkExpr);
  };
  const walkCond = (cond: Cond) => {
    if (cond.op === 'lte' || cond.op === 'lt' || cond.op === 'gt' || cond.op === 'gte' || cond.op === 'eq') {
      walkExpr(cond.left);
      walkExpr(cond.right);
    } else if (cond.op === 'all' || cond.op === 'any') cond.args.forEach(walkCond);
    else if (cond.op === 'not') walkCond(cond.arg);
  };
  formulas.forEach((formula) => walkExpr(formula.expr));
}

assertTestFitConfig(TEST_FIT_CONFIG);
