import assert from 'node:assert/strict';
import { test } from 'node:test';
import { streetLabelPoints, type StreetBlock, type StreetRoad, type StreetView } from './streetLabels.ts';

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

const pitched: StreetView = {
  centerLng: LNG,
  centerLat: LAT,
  zoom: 15.2,
  pitch: 68,
  bearing: 0,
  width: 1100,
  height: 800,
};

test('the same street from two tiles is one label, at a fixed size', () => {
  const roads: StreetRoad[] = [
    { name: 'Whitehall Drive', kind: 'residential', line: [at(0, 10), at(180, 10)] },
    { name: 'Whitehall Drive', kind: 'residential', line: [at(2, 18), at(180, 18)] },
    { name: 'Red Oak Drive', kind: 'residential', line: [at(0, 40), at(160, 40)] },
    { name: 'Red Oak Drive', kind: 'residential', line: [at(1, 48), at(160, 48)] },
  ];
  const labels = streetLabelPoints(roads, [], pitched);
  assert.equal(labels.filter((label) => label.text === 'Whitehall Drive').length, 1);
  assert.equal(labels.filter((label) => label.text === 'Red Oak Drive').length, 1);
  assert.ok(labels.every((label) => label.sizePx === 13));
});

test('adjacent street names cannot share the same screen box', () => {
  const labels = streetLabelPoints([
    { name: 'East 5th Avenue', kind: 'residential', line: [at(-80, 20), at(220, 20)] },
    { name: 'Ashley Street', kind: 'residential', line: [at(-80, 48), at(220, 48)] },
    { name: 'Marshall Place', kind: 'residential', line: [at(-80, 76), at(220, 76)] },
    { name: 'Kensington Drive', kind: 'residential', line: [at(-80, 104), at(220, 104)] },
  ], [], pitched);
  assert.ok(labels.length >= 1 && labels.length <= 2);
  const names = new Set(labels.map((label) => label.text));
  assert.equal(names.size, labels.length);
});

test('a long minor road keeps one label, and the horizon stays clear of minor names', () => {
  const near: StreetRoad[] = [];
  for (let i = 0; i < 5; i++) {
    const north = 30 + i * 140;
    near.push({ name: 'Cedarwood Drive', kind: 'residential', line: [at(0, north), at(120, north)] });
  }
  const far: StreetRoad[] = [];
  for (let i = 0; i < 30; i++) {
    far.push({
      name: `Court ${i}`,
      kind: 'service',
      line: [at(-40 + (i % 6) * 30, 1800 + Math.floor(i / 6) * 40), at(80, 1800 + Math.floor(i / 6) * 40)],
    });
  }
  const labels = streetLabelPoints([...near, ...far], [], pitched);
  assert.equal(labels.filter((label) => label.text === 'Cedarwood Drive').length, 1);
  assert.equal(labels.filter((label) => label.text.startsWith('Court')).length, 0);
});

test('an arterial can keep a label farther out than a minor road', () => {
  const labels = streetLabelPoints([
    { name: 'East 17th Avenue', kind: 'primary', line: [at(-200, 900), at(400, 900)] },
    { name: 'Pace Street', kind: 'residential', line: [at(-40, 900), at(80, 900)] },
  ], [], pitched);
  const avenue = labels.filter((label) => label.text === 'East 17th Avenue');
  assert.ok(avenue.length >= 1 && avenue.length <= 2);
  assert.equal(labels.filter((label) => label.text === 'Pace Street').length, 0);
  assert.ok(labels.every((label) => label.sizePx <= 13));
});

test('a road buried in a footprint gets no label', () => {
  const labels = streetLabelPoints([{
    name: 'Main Street',
    line: [at(10, 4), at(10, 26)],
  }], [block(0, 0, 40, 30, 12)]);
  assert.equal(labels.length, 0);
});
