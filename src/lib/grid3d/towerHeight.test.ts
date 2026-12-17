import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  UNTAGGED_POLE_HEIGHT_M,
  UNTAGGED_TOWER_HEIGHT_M,
  attachmentFraction,
  classifyStructure,
  estimateStructureHeightM,
  hasShieldWire,
  parseOsmHeightM,
  phaseSpacingM,
  spanIsDrawn,
  structureHeight,
} from './towerHeight';
import { parseVoltageKv } from './voltage';

test('tower height rises with voltage and hits the published knots', () => {
  const h69 = estimateStructureHeightM('tower', 69);
  const h230 = estimateStructureHeightM('tower', 230);
  const h345 = estimateStructureHeightM('tower', 345);
  const h500 = estimateStructureHeightM('tower', 500);
  const h765 = estimateStructureHeightM('tower', 765);
  assert.equal(h69, 24);
  assert.equal(h230, 40);
  assert.equal(h345, 48);
  assert.equal(h500, 55);
  assert.equal(h765, 64);
  assert.ok(h69 < h230 && h230 < h345 && h345 < h500 && h500 < h765);
});

test('heights between knots stay between the neighbors', () => {
  const h = estimateStructureHeightM('tower', 300);
  assert.ok(h > 40 && h < 48);
});

test('a missing voltage does not pretend to be a class', () => {
  assert.equal(estimateStructureHeightM('tower', null), UNTAGGED_TOWER_HEIGHT_M);
  assert.equal(estimateStructureHeightM('pole', null), UNTAGGED_POLE_HEIGHT_M);
});

test('poles stay shorter than towers and never pass the pole cap', () => {
  assert.ok(estimateStructureHeightM('pole', 69) < estimateStructureHeightM('tower', 69));
  assert.ok(estimateStructureHeightM('pole', 500) <= 24);
  assert.equal(estimateStructureHeightM('pole', 115), 22);
});

test('structure kind follows voltage, and an OSM design tag wins', () => {
  assert.equal(classifyStructure({ power: 'tower', voltageKv: 500 }), 'lattice');
  assert.equal(classifyStructure({ power: 'tower', voltageKv: 230 }), 'lattice');
  assert.equal(classifyStructure({ power: 'tower', voltageKv: 161 }), 'h-frame');
  assert.equal(classifyStructure({ power: 'tower', voltageKv: 69 }), 'h-frame');
  assert.equal(classifyStructure({ power: 'tower', voltageKv: 34 }), 'monopole');
  assert.equal(classifyStructure({ power: 'pole', voltageKv: 500 }), 'monopole');
  assert.equal(classifyStructure({ power: 'tower', voltageKv: null }), 'lattice');
  assert.equal(classifyStructure({ power: 'tower', voltageKv: 500, design: 'monopole' }), 'monopole');
  assert.equal(classifyStructure({ power: 'pole', voltageKv: 12, design: 'H-frame' }), 'h-frame');
  assert.equal(classifyStructure({ power: 'tower', voltageKv: 69, design: 'steel lattice' }), 'lattice');
});

test('a tagged OSM height is used and marked measured', () => {
  const measured = structureHeight({ power: 'tower', voltageKv: 500, osmHeight: '47.5' });
  assert.deepEqual(measured, { meters: 47.5, estimated: false });
  const feet = structureHeight({ power: 'tower', voltageKv: 230, osmHeight: "120 ft" });
  assert.equal(feet.estimated, false);
  assert.ok(Math.abs(feet.meters - 36.6) < 0.05);
  const missing = structureHeight({ power: 'tower', voltageKv: 500, osmHeight: '' });
  assert.equal(missing.estimated, true);
  assert.equal(missing.meters, 55);
});

test('parseOsmHeightM rejects empty and absurd values', () => {
  assert.equal(parseOsmHeightM(null), null);
  assert.equal(parseOsmHeightM('no'), null);
  assert.equal(parseOsmHeightM('0'), null);
  assert.equal(parseOsmHeightM('900 m'), null);
  assert.equal(parseOsmHeightM('32 m'), 32);
});

test('shield wire starts at 230 kV and phase spacing widens with voltage', () => {
  assert.equal(hasShieldWire(229), false);
  assert.equal(hasShieldWire(230), true);
  assert.equal(hasShieldWire(500), true);
  assert.equal(hasShieldWire(null), false);
  assert.ok(phaseSpacingM(500) > phaseSpacingM(230));
  assert.ok(phaseSpacingM(230) > phaseSpacingM(69));
  assert.ok(attachmentFraction('lattice') < attachmentFraction('h-frame'));
});

test('OSM voltage tags parse volts and the occasional kV', () => {
  assert.equal(parseVoltageKv('500000'), 500);
  assert.equal(parseVoltageKv('230000;138000'), 230);
  assert.equal(parseVoltageKv('345 kV'), 345);
  assert.equal(parseVoltageKv('500'), 500);
  assert.equal(parseVoltageKv(''), null);
  assert.equal(parseVoltageKv(undefined), null);
});

test('wood poles are drawn only on spans over 1.5 km', () => {
  assert.equal(spanIsDrawn('pole', 'pole', 400), false);
  assert.equal(spanIsDrawn('pole', 'tower', 1499), false);
  assert.equal(spanIsDrawn('pole', 'pole', 1600), true);
  assert.equal(spanIsDrawn('tower', 'tower', 400), true);
  assert.equal(spanIsDrawn('tower', 'tower', 1600), false);
});
