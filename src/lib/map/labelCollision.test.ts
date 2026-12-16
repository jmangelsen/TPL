import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  fullyInside,
  keepVisibleLabels,
  labelBox,
  symbolAnchor,
  symbolText,
} from './labelCollision.ts';

test('overlapping substation notes keep one label', () => {
  const kept = keepVisibleLabels([
    { text: 'Harvard Substation', x: 200, y: 300, sizePx: 12 },
    { text: 'Northwest Substation', x: 230, y: 312, sizePx: 12 },
    { text: 'Lyons Substation', x: 520, y: 180, sizePx: 12 },
  ], 800, 600);
  assert.equal(kept.filter((row) => row.text === 'Harvard Substation').length, 1);
  assert.equal(kept.filter((row) => row.text === 'Northwest Substation').length, 0);
  assert.equal(kept.filter((row) => row.text === 'Lyons Substation').length, 1);
});

test('a label that would render past the screen edge is dropped', () => {
  const box = labelBox(8, 200, 'venue', 28);
  assert.equal(fullyInside(box, 390, 844), false);
  const kept = keepVisibleLabels([
    { text: 'venue', x: 8, y: 420, sizePx: 28 },
    { text: 'Main Street', x: 180, y: 420, sizePx: 13 },
  ], 390, 844);
  assert.deepEqual(kept.map((row) => row.text), ['Main Street']);
});

test('Terry Substation stays and a street on the same spot yields', () => {
  const kept = keepVisibleLabels([
    { text: 'Terry Substation', x: 80, y: 360, sizePx: 12 },
    { text: 'Pace Street', x: 96, y: 368, sizePx: 13 },
  ], 1100, 800);
  assert.deepEqual(kept.map((row) => row.text), ['Terry Substation']);
});

test('a blocked street box rejects the next label', () => {
  const solar = labelBox(200, 240, "Jack's Solar Garden 1 MW", 12);
  const kept = keepVisibleLabels([
    { text: 'North 95th Street', x: 210, y: 246, sizePx: 13 },
  ], 800, 600, [solar]);
  assert.equal(kept.length, 0);
});

test('symbol anchors and voltage text come from the rendered feature', () => {
  assert.deepEqual(symbolAnchor({ type: 'Point', coordinates: [-105.1, 40.2] }), [-105.1, 40.2]);
  assert.deepEqual(symbolAnchor({ type: 'LineString', coordinates: [[0, 0], [1, 1], [2, 2]] }), [1, 1]);
  assert.equal(symbolText({ name: 'Ogallala Road;COUNTY ROAD 1' }), 'Ogallala Road');
  assert.equal(symbolText({ VOLTAGE: 115 }), '115 kV');
  assert.equal(symbolText({ text: 'unmapped structures' }), 'unmapped structures');
});
