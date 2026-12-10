/**
 * Test-fit engine catalog.
 *
 * Edit this file to change presets, component menus, compatibility rules,
 * climate boxes, and the coefficients inside the sizing formulas. The resolver
 * in engine.ts does not hardcode archetype math.
 *
 * An archetype is a preset: a name, a default IT load, and a choice for every
 * component. A future saved-preset library can store a ScenarioSelection and
 * run it back through resolveScenario. Side-by-side comparison is
 * compareScenarios on that same selection. Parcel massing should consume
 * ScenarioResult.massing and not re-derive power or water.
 *
 * Every number here is a rule of thumb for a desk screen, not an engineering study.
 */

export const SCREENING_GAL_PER_KWH = 0.35;

export const RULE_OF_THUMB = 'Rule of thumb, not an engineering study.';

/** WUE as a fraction of the 0.35 gal/IT kWh baseline, rounded to 0.001 gal. */
export function screeningWue(fractionOfBaseline: number): number {
  return Math.round(SCREENING_GAL_PER_KWH * fractionOfBaseline * 1000) / 1000;
}

export const CLIMATE_IDS = ['hot-humid', 'hot-dry', 'temperate', 'cool-dry', 'cold'] as const;
export type ClimateId = (typeof CLIMATE_IDS)[number];
export type ClimateTable = Record<ClimateId, number>;

export const REDUNDANCY_CODES = ['N', 'N+1', '2N', 'block'] as const;
export type RedundancyCode = (typeof REDUNDANCY_CODES)[number];

export const REDUNDANCY_SCREEN_LABEL: Record<RedundancyCode, string> = {
  N: 'N',
  'N+1': 'N+1',
  '2N': '2N',
  block: 'Block-redundant',
};

export interface VoltageScreenRule {
  maxGridMw: number;
  minKv: number;
  withinMiles: number;
}

export interface ClimateBox {
  west: number;
  south: number;
  east: number;
  north: number;
}

export interface ClimateDef {
  id: ClimateId;
  label: string;
  /** First matching box wins. Empty boxes never match; the default climate is the fallback. */
  boxes: ClimateBox[];
}

export interface CatalogOption {
  id: string;
  label: string;
  params?: Record<string, number>;
  byClimate?: Record<string, ClimateTable>;
  tags?: { screen?: RedundancyCode };
}

export interface ComponentDef {
  id: string;
  label: string;
  hint?: string;
  options: CatalogOption[];
}

export interface PresetDef {
  id: string;
  label: string;
  summary: string;
  itMw: number;
  itMwMin: number;
  itMwMax: number;
  choices: Record<string, string>;
}

export type Expr =
  | { op: 'num'; value: number }
  | { op: 'const'; id: string }
  | { op: 'ref'; id: string }
  | { op: 'param'; component: string; field: string }
  | { op: 'byClimate'; component: string; field: string }
  | { op: 'preset'; field: 'itMwMin' | 'itMwMax' }
  | { op: 'add'; args: Expr[] }
  | { op: 'mul'; args: Expr[] }
  | { op: 'div'; args: [Expr, Expr] }
  | { op: 'max'; args: Expr[] }
  | { op: 'min'; args: Expr[] }
  | { op: 'ceil'; arg: Expr }
  | { op: 'sqrt'; arg: Expr }
  | { op: 'round'; arg: Expr; digits: number }
  | { op: 'lookup'; table: string; key: Expr }
  | { op: 'screen'; field: 'minKv' | 'withinMiles'; gridMw: Expr }
  | { op: 'if'; cond: Cond; then: Expr; otherwise: Expr }
  | { op: 'switchChoice'; component: string; cases: Record<string, Expr> };

export type Cond =
  | { op: 'lte' | 'lt' | 'gt' | 'gte' | 'eq'; left: Expr; right: Expr }
  | { op: 'choiceIn'; component: string; options: string[] }
  | { op: 'climateIn'; climates: ClimateId[] }
  | { op: 'all' | 'any'; args: Cond[] }
  | { op: 'not'; arg: Cond };

export interface FormulaDef {
  id: string;
  expr: Expr;
}

export interface CompatRule {
  id: string;
  level: 'block' | 'warn';
  message: string;
  when: Cond;
}

export type OutputFormat = 'mw' | 'pue' | 'gal' | 'wue' | 'sqft' | 'acres' | 'gensets' | 'phases' | 'substation';

export interface OutputDisplay {
  id: string;
  label: string;
  format: OutputFormat;
  /** panel = spec/report lists. map = the footprint callout. */
  surfaces: ('panel' | 'map')[];
}

export interface TestFitConfig {
  disclaimer: string;
  notes: string[];
  defaultClimateId: ClimateId;
  defaultPresetId: string;
  limits: { itMw: { min: number; max: number } };
  constants: Record<string, number>;
  tables: Record<string, Record<string, number>>;
  /** Same bands the map voltage screen uses. Higher voltage counts. An open top uses Infinity. */
  voltageScreen: VoltageScreenRule[];
  climates: ClimateDef[];
  components: ComponentDef[];
  presets: PresetDef[];
  formulas: FormulaDef[];
  rules: CompatRule[];
  outputDisplay: OutputDisplay[];
}

const n = (value: number): Expr => ({ op: 'num', value });
const k = (id: string): Expr => ({ op: 'const', id });
const ref = (id: string): Expr => ({ op: 'ref', id });
const param = (component: string, field: string): Expr => ({ op: 'param', component, field });
const byClimate = (component: string, field: string): Expr => ({ op: 'byClimate', component, field });
const add = (...args: Expr[]): Expr => ({ op: 'add', args });
const mul = (...args: Expr[]): Expr => ({ op: 'mul', args });
const div = (left: Expr, right: Expr): Expr => ({ op: 'div', args: [left, right] });
const max = (...args: Expr[]): Expr => ({ op: 'max', args });
const ceil = (arg: Expr): Expr => ({ op: 'ceil', arg });
const sqrt = (arg: Expr): Expr => ({ op: 'sqrt', arg });
const round = (arg: Expr, digits: number): Expr => ({ op: 'round', arg, digits });
const lookup = (table: string, key: Expr): Expr => ({ op: 'lookup', table, key });
const screen = (field: 'minKv' | 'withinMiles', gridMw: Expr): Expr => ({ op: 'screen', field, gridMw });
const when = (cond: Cond, then: Expr, otherwise: Expr): Expr => ({ op: 'if', cond, then, otherwise });
const lte = (left: Expr, right: Expr): Cond => ({ op: 'lte', left, right });
const lt = (left: Expr, right: Expr): Cond => ({ op: 'lt', left, right });
const gt = (left: Expr, right: Expr): Cond => ({ op: 'gt', left, right });
const choiceIn = (component: string, options: string[]): Cond => ({ op: 'choiceIn', component, options });
const climateIn = (climates: ClimateId[]): Cond => ({ op: 'climateIn', climates });
const all = (...args: Cond[]): Cond => ({ op: 'all', args });
const any = (...args: Cond[]): Cond => ({ op: 'any', args });

function wueTable(fractions: ClimateTable): ClimateTable {
  return {
    'hot-humid': screeningWue(fractions['hot-humid']),
    'hot-dry': screeningWue(fractions['hot-dry']),
    temperate: screeningWue(fractions.temperate),
    'cool-dry': screeningWue(fractions['cool-dry']),
    cold: screeningWue(fractions.cold),
  };
}

const pue = (
  hotHumid: number,
  hotDry: number,
  temperate: number,
  coolDry: number,
  cold: number,
): ClimateTable => ({
  'hot-humid': hotHumid,
  'hot-dry': hotDry,
  temperate,
  'cool-dry': coolDry,
  cold,
});

export function voltageRuleForGridMw(gridMw: number, rules: VoltageScreenRule[]): VoltageScreenRule {
  return rules.find((rule) => gridMw <= rule.maxGridMw) ?? rules[rules.length - 1];
}

export const TEST_FIT_CONFIG: TestFitConfig = {
  disclaimer: RULE_OF_THUMB,
  notes: [
    'PUE and WUE are annual screening values. They follow the cooling choice and a coarse climate class taken from the drop point.',
    'The temperate water-tower WUE is the historical 0.35 gal per IT kWh. Other wet cells are fractions of that baseline, so editing the baseline rescales them.',
    'Air-cooled chillers use no water here. Direct-to-chip dry coolers use none in cool-dry and cold climates, and a small trim of the baseline where the air is hotter.',
    'Grid MW is IT MW times PUE, rounded to 0.1 MW. Backup generation covers that grid MW, not IT alone.',
    'Genset menus are the 2.5 MW and 3.0 MW unit classes. N+1 adds one unit, 2N doubles the set, and block-redundant adds one spare block of 4 units on top of whole blocks.',
    'Building area is rack count times white-space square feet times a cooling gross-up. The rack kW is the midpoint of the density band (105 kW stands in for 80–130+).',
    'Land is a per-IT-MW yard times a cooling factor, plus substation acres for the interconnect class, plus a pad per genset. It is at least 1.35 times the building.',
    'Substation MVA is grid MW times 1.15, divided by a 0.95 power factor.',
    'Adequate voltage and the mile window are the existing test-fit bands. A higher-voltage line counts. Auto interconnect follows that band.',
    'Liquid density on air-side cooling is blocked. Dry-climate towers and adiabatic units, an interconnect below the band, a load outside the preset’s usual range, and block redundancy on a tiny plant are warnings.',
  ],
  defaultClimateId: 'temperate',
  defaultPresetId: 'enterprise-colo',
  limits: { itMw: { min: 0.25, max: 2000 } },
  constants: {
    screeningGalPerKwh: SCREENING_GAL_PER_KWH,
    sqftPerAcre: 43560,
    gensetBlockSize: 4,
    gensetPadAcres: 0.04,
    powerFactor: 0.95,
    substationMargin: 1.15,
    minLandToBuilding: 1.35,
    /** Used when a 500 kV line is inside its window. That band has no upper MW. */
    reverseGridMwCap: 800,
  },
  tables: {
    substationAcresByKv: {
      '69': 1.5,
      '115': 2.5,
      '138': 3,
      '230': 6,
      '345': 10,
      '500': 16,
    },
  },
  voltageScreen: [
    { maxGridMw: 25, minKv: 69, withinMiles: 8 },
    { maxGridMw: 80, minKv: 115, withinMiles: 12 },
    { maxGridMw: 200, minKv: 230, withinMiles: 15 },
    { maxGridMw: 500, minKv: 345, withinMiles: 20 },
    { maxGridMw: Infinity, minKv: 500, withinMiles: 25 },
  ],
  climates: [
    {
      id: 'hot-humid',
      label: 'Hot-humid',
      boxes: [{ west: -98, south: 25, east: -75, north: 36 }],
    },
    {
      id: 'hot-dry',
      label: 'Hot-dry',
      boxes: [{ west: -117, south: 31, east: -103, north: 37.2 }],
    },
    {
      id: 'cool-dry',
      label: 'Cool-dry',
      boxes: [{ west: -109.2, south: 37, east: -102, north: 41.2 }],
    },
    {
      id: 'cold',
      label: 'Cold',
      boxes: [{ west: -125, south: 43.5, east: -66, north: 49.5 }],
    },
    {
      id: 'temperate',
      label: 'Temperate',
      boxes: [],
    },
  ],
  components: [
    {
      id: 'density',
      label: 'Rack density',
      hint: 'Rack count uses the midpoint of the band.',
      options: [
        {
          id: 'air-10-15',
          label: 'Air · 10–15 kW/rack',
          params: { kwPerRack: 12.5, whiteSpaceSqftPerRack: 36, landAcresPerItMw: 0.7 },
        },
        {
          id: 'hd-air-20-40',
          label: 'High-density air · 20–40 kW/rack',
          params: { kwPerRack: 30, whiteSpaceSqftPerRack: 32, landAcresPerItMw: 0.62 },
        },
        {
          id: 'liquid-80-130',
          label: 'Liquid AI · 80–130+ kW/rack',
          params: { kwPerRack: 105, whiteSpaceSqftPerRack: 28, landAcresPerItMw: 0.4 },
        },
      ],
    },
    {
      id: 'cooling',
      label: 'Cooling',
      hint: 'PUE and WUE come from this choice and the climate class.',
      options: [
        {
          id: 'air-chiller',
          label: 'Air-cooled chillers',
          params: { buildingGrossUp: 2.4, landFactor: 1.05, airCooled: 1 },
          byClimate: {
            pueByClimate: pue(1.5, 1.45, 1.35, 1.3, 1.28),
            wueByClimate: wueTable({ 'hot-humid': 0, 'hot-dry': 0, temperate: 0, 'cool-dry': 0, cold: 0 }),
          },
        },
        {
          id: 'water-tower',
          label: 'Water-cooled with towers',
          params: { buildingGrossUp: 2.2, landFactor: 1.15, airCooled: 0 },
          byClimate: {
            pueByClimate: pue(1.4, 1.32, 1.25, 1.22, 1.2),
            wueByClimate: wueTable({ 'hot-humid': 1.15, 'hot-dry': 1.25, temperate: 1, 'cool-dry': 0.85, cold: 0.7 }),
          },
        },
        {
          id: 'adiabatic',
          label: 'Adiabatic / evaporative',
          params: { buildingGrossUp: 2, landFactor: 1, airCooled: 0 },
          byClimate: {
            pueByClimate: pue(1.32, 1.2, 1.16, 1.12, 1.15),
            wueByClimate: wueTable({ 'hot-humid': 0.7, 'hot-dry': 0.85, temperate: 0.45, 'cool-dry': 0.25, cold: 0.15 }),
          },
        },
        {
          id: 'dtc-dry',
          label: 'Direct-to-chip liquid with dry coolers',
          params: { buildingGrossUp: 1.8, landFactor: 1.25, airCooled: 0 },
          byClimate: {
            pueByClimate: pue(1.22, 1.16, 1.12, 1.09, 1.1),
            wueByClimate: wueTable({ 'hot-humid': 0.1, 'hot-dry': 0.06, temperate: 0.03, 'cool-dry': 0, cold: 0 }),
          },
        },
      ],
    },
    {
      id: 'redundancy',
      label: 'Power redundancy',
      hint: 'N+1 and 2N change the genset count. Block-redundant adds one spare block. All three ask the map for a second feed.',
      options: [
        { id: 'n-plus-1', label: 'N+1', tags: { screen: 'N+1' } },
        { id: 'two-n', label: '2N', tags: { screen: '2N' } },
        { id: 'block', label: 'Block-redundant', tags: { screen: 'block' } },
      ],
    },
    {
      id: 'genset',
      label: 'Backup generation',
      hint: 'Pick the unit class. The count is derived from grid MW and redundancy.',
      options: [
        { id: 'mw-2-5', label: '2.5 MW gensets', params: { unitMw: 2.5 } },
        { id: 'mw-3', label: '3.0 MW gensets', params: { unitMw: 3 } },
      ],
    },
    {
      id: 'voltage',
      label: 'Utility interconnect',
      hint: 'Auto follows the voltage screen for this grid MW. A lower class is warned.',
      options: [
        { id: 'auto', label: 'Auto from load', params: { kv: 0 } },
        { id: 'kv-69', label: '69 kV', params: { kv: 69 } },
        { id: 'kv-115', label: '115 kV', params: { kv: 115 } },
        { id: 'kv-138', label: '138 kV', params: { kv: 138 } },
        { id: 'kv-230', label: '230 kV', params: { kv: 230 } },
        { id: 'kv-345', label: '345 kV', params: { kv: 345 } },
        { id: 'kv-500', label: '500 kV', params: { kv: 500 } },
      ],
    },
    {
      id: 'phases',
      label: 'Build phases',
      hint: 'Phases split the IT load. Land and power are for the full build.',
      options: [
        { id: 'p1', label: '1 phase', params: { count: 1 } },
        { id: 'p2', label: '2 phases', params: { count: 2 } },
        { id: 'p3', label: '3 phases', params: { count: 3 } },
        { id: 'p4', label: '4 phases', params: { count: 4 } },
        { id: 'p6', label: '6 phases', params: { count: 6 } },
      ],
    },
  ],
  presets: [
    {
      id: 'enterprise-colo',
      label: 'Enterprise / Colo',
      summary: 'Uptime Tier III style',
      itMw: 20,
      itMwMin: 5,
      itMwMax: 80,
      choices: {
        density: 'air-10-15',
        cooling: 'water-tower',
        redundancy: 'n-plus-1',
        genset: 'mw-3',
        voltage: 'auto',
        phases: 'p2',
      },
    },
    {
      id: 'hyperscale',
      label: 'Hyperscale cloud',
      summary: 'Adiabatic hall, block-redundant',
      itMw: 100,
      itMwMin: 40,
      itMwMax: 500,
      choices: {
        density: 'hd-air-20-40',
        cooling: 'adiabatic',
        redundancy: 'block',
        genset: 'mw-3',
        voltage: 'auto',
        phases: 'p4',
      },
    },
    {
      id: 'ai-training',
      label: 'AI training',
      summary: 'Liquid cooled',
      itMw: 150,
      itMwMin: 40,
      itMwMax: 600,
      choices: {
        density: 'liquid-80-130',
        cooling: 'dtc-dry',
        redundancy: 'n-plus-1',
        genset: 'mw-3',
        voltage: 'auto',
        phases: 'p3',
      },
    },
    {
      id: 'edge',
      label: 'Edge',
      summary: 'Small air-cooled site',
      itMw: 2,
      itMwMin: 0.25,
      itMwMax: 10,
      choices: {
        density: 'air-10-15',
        cooling: 'air-chiller',
        redundancy: 'n-plus-1',
        genset: 'mw-2-5',
        voltage: 'auto',
        phases: 'p1',
      },
    },
  ],
  formulas: [
    { id: 'itKw', expr: mul(ref('itMw'), n(1000)) },
    { id: 'pue', expr: byClimate('cooling', 'pueByClimate') },
    { id: 'gridMw', expr: round(mul(ref('itMw'), ref('pue')), 1) },
    { id: 'wueGalPerKwh', expr: byClimate('cooling', 'wueByClimate') },
    { id: 'waterGalPerDay', expr: round(mul(ref('itKw'), n(24), ref('wueGalPerKwh')), 0) },
    { id: 'racks', expr: ceil(div(ref('itKw'), param('density', 'kwPerRack'))) },
    {
      id: 'buildingSqft',
      expr: round(mul(ref('racks'), param('density', 'whiteSpaceSqftPerRack'), param('cooling', 'buildingGrossUp')), 0),
    },
    { id: 'buildingAcres', expr: round(div(ref('buildingSqft'), k('sqftPerAcre')), 2) },
    { id: 'adequateKv', expr: screen('minKv', ref('gridMw')) },
    { id: 'withinMiles', expr: screen('withinMiles', ref('gridMw')) },
    {
      id: 'selectedKv',
      expr: when(choiceIn('voltage', ['auto']), ref('adequateKv'), param('voltage', 'kv')),
    },
    { id: 'gensetUnitMw', expr: param('genset', 'unitMw') },
    { id: 'gensetNeeded', expr: ceil(div(ref('gridMw'), ref('gensetUnitMw'))) },
    {
      id: 'gensetCount',
      expr: when(
        lte(ref('gridMw'), n(0)),
        n(0),
        {
          op: 'switchChoice',
          component: 'redundancy',
          cases: {
            'n-plus-1': add(ref('gensetNeeded'), n(1)),
            'two-n': mul(ref('gensetNeeded'), n(2)),
            block: add(
              mul(max(n(1), ceil(div(ref('gensetNeeded'), k('gensetBlockSize')))), k('gensetBlockSize')),
              k('gensetBlockSize'),
            ),
          },
        },
      ),
    },
    { id: 'substationAcres', expr: lookup('substationAcresByKv', ref('selectedKv')) },
    {
      id: 'substationMva',
      expr: round(div(mul(ref('gridMw'), k('substationMargin')), k('powerFactor')), 1),
    },
    {
      id: 'landAcres',
      expr: round(
        max(
          add(
            mul(ref('itMw'), param('density', 'landAcresPerItMw'), param('cooling', 'landFactor')),
            ref('substationAcres'),
            mul(ref('gensetCount'), k('gensetPadAcres')),
          ),
          mul(ref('buildingAcres'), k('minLandToBuilding')),
        ),
        1,
      ),
    },
    { id: 'phases', expr: param('phases', 'count') },
    { id: 'itMwPerPhase', expr: round(div(ref('itMw'), ref('phases')), 1) },
    { id: 'siteSideFt', expr: round(sqrt(mul(ref('landAcres'), k('sqftPerAcre'))), 0) },
    { id: 'buildingSideFt', expr: round(sqrt(ref('buildingSqft')), 0) },
  ],
  rules: [
    {
      id: 'liquid-air',
      level: 'block',
      message: 'Liquid rack density (80–130+ kW) cannot pair with air-cooled chillers. Those chillers reject room heat, not a direct-to-chip loop. Use dry coolers or water-cooled towers.',
      when: all(choiceIn('density', ['liquid-80-130']), choiceIn('cooling', ['air-chiller'])),
    },
    {
      id: 'liquid-adiabatic',
      level: 'block',
      message: 'Liquid rack density needs a coolant loop. Adiabatic units cool air. Use direct-to-chip dry coolers or water-cooled towers.',
      when: all(choiceIn('density', ['liquid-80-130']), choiceIn('cooling', ['adiabatic'])),
    },
    {
      id: 'hd-air-chiller',
      level: 'warn',
      message: 'Air-cooled chillers are a weak match above about 20 kW per rack. High-density air usually wants towers, adiabatic units, or a liquid assist.',
      when: all(choiceIn('density', ['hd-air-20-40']), choiceIn('cooling', ['air-chiller'])),
    },
    {
      id: 'air-density-liquid',
      level: 'warn',
      message: 'Direct-to-chip liquid is more plant than a 10–15 kW rack needs. The sizing still runs.',
      when: all(choiceIn('density', ['air-10-15']), choiceIn('cooling', ['dtc-dry'])),
    },
    {
      id: 'hd-air-liquid',
      level: 'warn',
      message: 'Direct-to-chip at 20–40 kW is optional. Most of this density is still cooled in the room.',
      when: all(choiceIn('density', ['hd-air-20-40']), choiceIn('cooling', ['dtc-dry'])),
    },
    {
      id: 'dry-climate-water',
      level: 'warn',
      message: 'Towers and adiabatic units use water. This climate class is dry, so the WUE figure is a screening load on a scarce supply, not a water right.',
      when: all(choiceIn('cooling', ['water-tower', 'adiabatic']), climateIn(['hot-dry', 'cool-dry'])),
    },
    {
      id: 'voltage-low',
      level: 'warn',
      message: 'The selected interconnect is below the voltage class this grid MW screens to. Distance still uses the higher class.',
      when: all(
        { op: 'not', arg: choiceIn('voltage', ['auto']) },
        lt(param('voltage', 'kv'), ref('adequateKv')),
      ),
    },
    {
      id: 'load-outside-preset',
      level: 'warn',
      message: 'This IT load is outside the usual range stamped on the selected preset. The sizing still runs.',
      when: any(lt(ref('itMw'), { op: 'preset', field: 'itMwMin' }), gt(ref('itMw'), { op: 'preset', field: 'itMwMax' })),
    },
    {
      id: 'block-on-small',
      level: 'warn',
      message: 'Block redundancy adds a full spare block. On a plant smaller than one block, that spare is most of the generation.',
      when: all(choiceIn('redundancy', ['block']), lt(ref('gensetNeeded'), k('gensetBlockSize'))),
    },
  ],
  outputDisplay: [
    { id: 'gridMw', label: 'Grid', format: 'mw', surfaces: ['panel', 'map'] },
    { id: 'pue', label: 'PUE', format: 'pue', surfaces: ['panel'] },
    { id: 'waterGalPerDay', label: 'Water', format: 'gal', surfaces: ['panel', 'map'] },
    { id: 'wueGalPerKwh', label: 'WUE', format: 'wue', surfaces: ['panel'] },
    { id: 'buildingSqft', label: 'Building', format: 'sqft', surfaces: ['panel', 'map'] },
    { id: 'landAcres', label: 'Land', format: 'acres', surfaces: ['panel', 'map'] },
    { id: 'substationMva', label: 'Substation', format: 'substation', surfaces: ['panel', 'map'] },
    { id: 'gensetCount', label: 'Gensets', format: 'gensets', surfaces: ['panel', 'map'] },
    { id: 'phases', label: 'Phases', format: 'phases', surfaces: ['panel'] },
  ],
};
