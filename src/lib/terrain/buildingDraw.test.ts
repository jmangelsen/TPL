import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chooseNear, uniqueBuildings, type BuildingStamp } from './buildingDraw.ts';

const LAT = 40.15;
const LNG = -105.08;

function at(east: number, north: number): [number, number] {
  return [
    LNG + east / (111320 * Math.cos((LAT * Math.PI) / 180)),
    LAT + north / 110540,
  ];
}

function house(east: number, north: number, id: string | null, zoom: number): BuildingStamp {
  return {
    id,
    zoom,
    ring: [at(east, north), at(east + 12, north), at(east + 12, north + 8), at(east, north + 8)],
  };
}

test('a building that arrives from two zooms is drawn once', () => {
  const parent = house(0, 0, 'osm-100', 13);
  const child = {
    id: 'osm-100',
    zoom: 14,
    ring: [at(0.4, 0.3), at(12.2, 0.2), at(12.1, 8.4), at(0.2, 8.1), at(0.4, 0.3)],
  };
  const neighbor = house(22, 0, 'osm-200', 14);
  const kept = uniqueBuildings([parent, child, neighbor, house(22.8, 0.4, null, 13)]);
  assert.equal(kept.length, 2);
  const ids = kept.map((row) => row.id).sort();
  assert.deepEqual(ids, ['osm-100', 'osm-200']);
  const winner = kept.find((row) => row.id === 'osm-100');
  assert.equal(winner?.zoom, 14);
  assert.ok((winner?.ring.length ?? 0) > parent.ring.length);
});

test('a coarser copy of the same house is dropped and the neighbor stays', () => {
  const child = house(0, 0, 'osm-1', 14);
  const copy = house(1.2, 0.6, 'osm-1b', 13);
  const neighbor = house(40, 10, 'osm-9', 13);
  const kept = uniqueBuildings([child, copy, neighbor]);
  assert.deepEqual(kept.map((row) => row.id).sort(), ['osm-1', 'osm-9']);
  assert.equal(kept.find((row) => row.id === 'osm-1')?.zoom, 14);
});

test('distinct houses that share a tile are all drawn', () => {
  const rows = [];
  for (let i = 0; i < 40; i++) rows.push(house((i % 8) * 28, Math.floor(i / 8) * 28, `h${i}`, i % 5 === 0 ? 13 : 14));
  assert.equal(uniqueBuildings(rows).length, 40);
});

test('two houses a lot apart both stay', () => {
  const kept = uniqueBuildings([
    house(0, 0, null, 14),
    house(40, 30, null, 14),
    house(80, 0, 'osm-3', 14),
  ]);
  assert.equal(kept.length, 3);
});

test('the near set does not swap when the cap boundary jitters', () => {
  const items = Array.from({ length: 260 }, (_, i) => ({ key: `b${i}`, dist: 20 + i }));
  const first = chooseNear(items, 400, 240, new Set());
  assert.equal(first.length, 240);
  const held = new Set(first.map((row) => row.key));
  const jittered = items.map((row, i) => ({ ...row, dist: row.dist + (i === 239 ? 2 : i === 240 ? -2 : 0) }));
  const second = chooseNear(jittered, 400, 240, held);
  assert.equal(second.length, 240);
  assert.ok(second.some((row) => row.key === 'b239'));
  assert.ok(!second.some((row) => row.key === 'b240'));
});
