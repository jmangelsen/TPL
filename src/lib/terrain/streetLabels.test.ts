import assert from 'node:assert/strict';
import { test } from 'node:test';
import { streetLabelPoints, type StreetBlock, type StreetRoad } from './streetLabels.ts';

const LAT = 40.1672;
const LNG = -105.1015;

function at(east: number, north: number): [number, number] {
  return [
    LNG + east / (111320 * Math.cos((LAT * Math.PI) / 180)),
    LAT + north / 110540,
  ];
}

function block(east: number, north: number, width: number, depth: number, heightM: number): StreetBlock {
  return {
    heightM,
    ring: [
      at(east, north),
      at(east + width, north),
      at(east + width, north + depth),
      at(east, north + depth),
    ],
  };
}

test('a street between buildings keeps a label in the gap and lifts it over the roofs', () => {
  const roads: StreetRoad[] = [{
    name: 'Emery Street',
    line: [at(0, 6), at(0, 160)],
  }];
  const blocks = [
    block(-24, 0, 16, 22, 18),
    block(8, 0, 16, 22, 11),
  ];
  const labels = streetLabelPoints(roads, blocks);
  assert.ok(labels.length >= 1);
  assert.equal(labels[0].text, 'Emery Street');
  assert.ok(labels[0].liftM >= 18 + 2, `lift ${labels[0].liftM}`);
  assert.ok(labels[0].liftM <= 28);
});

test('an open street stays just above the road', () => {
  const labels = streetLabelPoints([{
    name: 'Hover Street',
    line: [at(0, 0), at(0, 200)],
  }], []);
  assert.ok(labels.length >= 1);
  assert.ok(labels.every((label) => label.liftM === 4));
});

test('a road buried in a footprint gets no label', () => {
  const labels = streetLabelPoints([{
    name: 'Main Street',
    line: [at(10, 4), at(10, 26)],
  }], [block(0, 0, 40, 30, 12)]);
  assert.equal(labels.length, 0);
});
