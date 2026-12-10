import assert from 'node:assert/strict';
import test from 'node:test';
import { SCREENING_GAL_PER_KWH, TEST_FIT_CONFIG, screeningWue } from './assumptions';
import {
  applyFit,
  climateFromLonLat,
  compareScenarios,
  resolveScenario,
  selectionFromPreset,
  whatFits,
} from './engine';
import { ruleForGridMw, SCREEN_RULES } from './screen';
import { defaultWaterGalPerDay, gridMw, specFromResult } from './spec';

function round(value: number, digits: number): number {
  const places = 10 ** digits;
  return Math.round(value * places) / places;
}

test('voltage bands stay the existing test-fit screen', () => {
  assert.deepEqual(
    SCREEN_RULES.map((rule) => [rule.maxGridMw, rule.minKv, rule.withinMiles]),
    [
      [25, 69, 8],
      [80, 115, 12],
      [200, 230, 15],
      [500, 345, 20],
      [Infinity, 500, 25],
    ],
  );
  assert.equal(ruleForGridMw(25).minKv, 69);
  assert.equal(ruleForGridMw(25.1).minKv, 115);
  assert.equal(ruleForGridMw(80).minKv, 115);
  assert.equal(ruleForGridMw(80.1).minKv, 230);
  assert.equal(ruleForGridMw(200).minKv, 230);
  assert.equal(ruleForGridMw(200.1).minKv, 345);
  assert.equal(ruleForGridMw(500).minKv, 345);
  assert.equal(ruleForGridMw(500.1).minKv, 500);
});

test('enterprise colo in a temperate climate matches the worked screening example', () => {
  const result = resolveScenario(selectionFromPreset('enterprise-colo'), { climateId: 'temperate' });
  const it = 20;
  const pue = 1.25;
  const wue = SCREENING_GAL_PER_KWH;
  assert.equal(result.outputs.pue, pue);
  assert.equal(result.outputs.wueGalPerKwh, wue);
  assert.equal(result.outputs.gridMw, round(it * pue, 1));
  assert.equal(result.outputs.waterGalPerDay, Math.round(it * 1000 * 24 * wue));
  assert.equal(result.outputs.waterGalPerDay, defaultWaterGalPerDay(it, false));
  assert.equal(result.outputs.racks, Math.ceil((it * 1000) / 12.5));
  assert.equal(result.outputs.buildingSqft, Math.round(1600 * 36 * 2.2));
  assert.equal(result.outputs.adequateKv, 69);
  assert.equal(result.outputs.withinMiles, 8);
  assert.equal(result.outputs.selectedKv, 69);
  assert.equal(result.outputs.gensetNeeded, Math.ceil(25 / 3));
  assert.equal(result.outputs.gensetCount, 10);
  assert.equal(result.outputs.substationAcres, 1.5);
  assert.equal(result.outputs.substationMva, round((25 * 1.15) / 0.95, 1));
  assert.equal(result.outputs.landAcres, 18);
  assert.equal(result.outputs.phases, 2);
  assert.equal(result.outputs.itMwPerPhase, 10);
  assert.equal(result.airCooled, false);
  assert.equal(result.redundancy, 'N+1');
  assert.equal(result.blocked, false);
  assert.equal(gridMw(specFromResult(result)), result.outputs.gridMw);
  assert.ok(result.massing.siteSideFt > result.massing.buildingSideFt);
});

test('Front Range climate lowers tower water from the 0.35 baseline and warns', () => {
  assert.equal(climateFromLonLat(-104.78, 39.78), 'cool-dry');
  assert.equal(climateFromLonLat(-112.07, 33.45), 'hot-dry');
  assert.equal(climateFromLonLat(-84.39, 33.75), 'hot-humid');
  assert.equal(climateFromLonLat(-83, 39.96), 'temperate');
  assert.equal(climateFromLonLat(-93.2, 45), 'cold');

  const result = resolveScenario(selectionFromPreset('enterprise-colo'), { climateId: 'cool-dry' });
  assert.equal(result.outputs.pue, 1.22);
  assert.equal(result.outputs.wueGalPerKwh, screeningWue(0.85));
  assert.ok(result.outputs.wueGalPerKwh < SCREENING_GAL_PER_KWH);
  assert.equal(result.outputs.waterGalPerDay, Math.round(20 * 1000 * 24 * result.outputs.wueGalPerKwh));
  assert.equal(result.outputs.gridMw, round(20 * 1.22, 1));
  assert.ok(result.issues.some((issue) => issue.id === 'dry-climate-water' && issue.level === 'warn'));
  assert.equal(result.blocked, false);
});

test('genset count follows redundancy and the unit class', () => {
  const base = selectionFromPreset('enterprise-colo', 8);
  const nPlus = resolveScenario(base, { climateId: 'temperate' });
  assert.equal(nPlus.outputs.gridMw, 10);
  assert.equal(nPlus.outputs.gensetNeeded, 4);
  assert.equal(nPlus.outputs.gensetCount, 5);

  const twoN = resolveScenario(
    { ...base, choices: { ...base.choices, redundancy: 'two-n' } },
    { climateId: 'temperate' },
  );
  assert.equal(twoN.outputs.gensetCount, 8);

  const block = resolveScenario(
    { ...base, choices: { ...base.choices, redundancy: 'block' } },
    { climateId: 'temperate' },
  );
  assert.equal(block.outputs.gensetCount, 8);
  assert.equal(block.redundancy, 'block');

  const small = resolveScenario(
    { ...base, itMw: 6, choices: { ...base.choices, redundancy: 'block' } },
    { climateId: 'temperate' },
  );
  assert.equal(small.outputs.gensetNeeded, 3);
  assert.ok(small.issues.some((issue) => issue.id === 'block-on-small'));

  const smallerUnits = resolveScenario(
    { ...base, choices: { ...base.choices, genset: 'mw-2-5' } },
    { climateId: 'temperate' },
  );
  assert.equal(smallerUnits.outputs.gensetUnitMw, 2.5);
  assert.equal(smallerUnits.outputs.gensetNeeded, Math.ceil(10 / 2.5));
  assert.equal(smallerUnits.outputs.gensetCount, Math.ceil(10 / 2.5) + 1);
});

test('hyperscale block redundancy adds one spare block', () => {
  const result = resolveScenario(selectionFromPreset('hyperscale'), { climateId: 'temperate' });
  assert.equal(result.outputs.pue, 1.16);
  assert.equal(result.outputs.gridMw, 116);
  const needed = Math.ceil(116 / 3);
  const blocks = Math.max(1, Math.ceil(needed / TEST_FIT_CONFIG.constants.gensetBlockSize));
  assert.equal(result.outputs.gensetNeeded, needed);
  assert.equal(result.outputs.gensetCount, blocks * 4 + 4);
  assert.equal(result.outputs.adequateKv, 230);
});

test('edge is air-cooled and uses no water; AI dry coolers use none on the Front Range', () => {
  const edge = resolveScenario(selectionFromPreset('edge'), { climateId: 'cool-dry' });
  assert.equal(edge.airCooled, true);
  assert.equal(edge.outputs.wueGalPerKwh, 0);
  assert.equal(edge.outputs.waterGalPerDay, 0);
  assert.equal(edge.outputs.waterGalPerDay, defaultWaterGalPerDay(edge.selection.itMw, true));
  assert.equal(edge.outputs.gensetUnitMw, 2.5);

  const ai = resolveScenario(selectionFromPreset('ai-training'), { climateId: 'cool-dry' });
  assert.equal(ai.outputs.pue, 1.09);
  assert.equal(ai.outputs.wueGalPerKwh, 0);
  assert.equal(ai.outputs.waterGalPerDay, 0);
  assert.equal(ai.blocked, false);
  assert.equal(ai.outputs.adequateKv, 230);
});

test('liquid density on plain air cooling is blocked; towers and dry coolers are not', () => {
  const ai = selectionFromPreset('ai-training');
  const air = resolveScenario(
    { ...ai, choices: { ...ai.choices, cooling: 'air-chiller' } },
    { climateId: 'cool-dry' },
  );
  assert.equal(air.blocked, true);
  assert.ok(air.issues.some((issue) => issue.id === 'liquid-air' && issue.level === 'block'));
  assert.ok(air.outputs.gridMw > 0);

  const adiabatic = resolveScenario(
    { ...ai, choices: { ...ai.choices, cooling: 'adiabatic' } },
    { climateId: 'temperate' },
  );
  assert.equal(adiabatic.blocked, true);
  assert.ok(adiabatic.issues.some((issue) => issue.id === 'liquid-adiabatic'));

  const towers = resolveScenario(
    { ...ai, choices: { ...ai.choices, cooling: 'water-tower' } },
    { climateId: 'temperate' },
  );
  assert.equal(towers.blocked, false);
  assert.equal(towers.outputs.wueGalPerKwh, SCREENING_GAL_PER_KWH);

  const dry = resolveScenario(ai, { climateId: 'temperate' });
  assert.equal(dry.blocked, false);
  assert.equal(dry.label.includes('adjusted'), false);
});

test('an interconnect below the screen is warned and does not change the adequate class', () => {
  const base = selectionFromPreset('hyperscale');
  const picked = resolveScenario(
    { ...base, choices: { ...base.choices, voltage: 'kv-69' } },
    { climateId: 'temperate' },
  );
  assert.equal(picked.outputs.adequateKv, 230);
  assert.equal(picked.outputs.selectedKv, 69);
  assert.equal(picked.outputs.substationAcres, 1.5);
  assert.ok(picked.issues.some((issue) => issue.id === 'voltage-low'));
  assert.equal(picked.blocked, false);
  assert.equal(picked.adjusted, true);
  assert.match(picked.label, /adjusted/);
});

test('a load outside the preset range warns, and the catalog substitutes an unknown choice', () => {
  const outside = resolveScenario(selectionFromPreset('enterprise-colo', 2), { climateId: 'temperate' });
  assert.ok(outside.issues.some((issue) => issue.id === 'load-outside-preset'));

  const broken = selectionFromPreset('enterprise-colo');
  broken.choices.cooling = 'not-a-cooler';
  const repaired = resolveScenario(broken, { climateId: 'temperate' });
  assert.equal(repaired.selection.choices.cooling, 'water-tower');
  assert.ok(repaired.issues.some((issue) => issue.id === 'repair-cooling'));
});

test('presets, formulas, and rules are data: a cloned catalog changes the result', () => {
  const config = structuredClone(TEST_FIT_CONFIG);
  const cooling = config.components.find((component) => component.id === 'cooling');
  const tower = cooling?.options.find((option) => option.id === 'water-tower');
  assert.ok(tower?.byClimate?.pueByClimate);
  tower!.byClimate!.pueByClimate.temperate = 2;
  config.constants.gensetBlockSize = 2;
  config.rules.push({
    id: 'no-air-chiller',
    level: 'block',
    message: 'Air-cooled chillers are closed in this catalog.',
    when: { op: 'choiceIn', component: 'cooling', options: ['air-chiller'] },
  });

  const enterprise = resolveScenario(selectionFromPreset('enterprise-colo', undefined, config), { climateId: 'temperate' }, config);
  assert.equal(enterprise.outputs.pue, 2);
  assert.equal(enterprise.outputs.gridMw, 40);

  const stock = resolveScenario(selectionFromPreset('enterprise-colo'), { climateId: 'temperate' });
  assert.equal(stock.outputs.pue, 1.25);

  const edge = resolveScenario(selectionFromPreset('edge', undefined, config), { climateId: 'temperate' }, config);
  assert.equal(edge.blocked, true);
  assert.ok(edge.issues.some((issue) => issue.id === 'no-air-chiller'));
  const stockEdge = resolveScenario(selectionFromPreset('edge'), { climateId: 'temperate' });
  assert.equal(stockEdge.blocked, false);

  const hyper = resolveScenario(selectionFromPreset('hyperscale', undefined, config), { climateId: 'temperate' }, config);
  const needed = Math.ceil(hyper.outputs.gridMw / 3);
  const blocks = Math.max(1, Math.ceil(needed / 2));
  assert.equal(hyper.outputs.gensetCount, blocks * 2 + 2);
});

test('compareScenarios resolves each selection on its own', () => {
  const [small, large] = compareScenarios(
    [selectionFromPreset('enterprise-colo', 20), selectionFromPreset('enterprise-colo', 40)],
    { climateId: 'temperate' },
  );
  assert.equal(small.outputs.pue, large.outputs.pue);
  assert.equal(large.outputs.gridMw, 50);
  assert.notEqual(small.massing.landAcres, large.massing.landAcres);
  assert.equal(small.massing.phases, 2);
});

test('what fits here names the voltage window as the limit', () => {
  const small = whatFits(
    [
      { miles: 3, voltageKv: 69 },
      { miles: 40, voltageKv: 230 },
    ],
    { climateId: 'cool-dry' },
  );
  assert.equal(small.maxGridMw, 25);
  assert.equal(small.adequateKv, 69);
  assert.equal(small.nearestMiles, 3);
  assert.match(small.limitingFactor, /69 kV/);
  assert.match(small.limitingFactor, /25 MW/);
  assert.match(small.limitingFactor, /limit/);
  assert.equal(small.largestDefaultPresetId, 'enterprise-colo');
  const applied = applyFit(small);
  assert.equal(applied.selection?.presetId, 'enterprise-colo');
  assert.equal(applied.selection?.itMw, 20);
  assert.match(applied.fit.appliedNote, /Enterprise/);

  const wide = whatFits(
    [
      { miles: 10, voltageKv: 345 },
      { miles: 40, voltageKv: 500 },
    ],
    { climateId: 'cool-dry' },
  );
  assert.equal(wide.maxGridMw, 500);
  assert.equal(wide.capped, false);
  assert.match(wide.limitingFactor, /345 kV/);
  assert.match(wide.limitingFactor, /500 kV/);
  assert.equal(wide.largestDefaultPresetId, 'ai-training');
  assert.equal(wide.largestItPresetId, 'ai-training');
  const ai = wide.presets.find((preset) => preset.presetId === 'ai-training');
  assert.equal(ai?.maxItMw, round(500 / 1.09, 1));
  assert.equal(ai?.defaultFits, true);

  const open = whatFits([{ miles: 10, voltageKv: 500 }], { climateId: 'temperate' });
  assert.equal(open.capped, true);
  assert.equal(open.maxGridMw, TEST_FIT_CONFIG.constants.reverseGridMwCap);
  assert.match(open.limitingFactor, /800/);

  const none = whatFits([], { climateId: 'cool-dry' });
  assert.equal(none.maxGridMw, 0);
  assert.equal(none.largestDefaultPresetId, null);
  assert.equal(applyFit(none).selection, null);
  assert.match(none.limitingFactor, /No transmission line/);
});
