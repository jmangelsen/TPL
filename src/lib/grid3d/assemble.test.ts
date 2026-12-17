import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assembleOsm } from './assemble';
import type { OsmExtract, OsmNode, OsmWay } from './overpass';

function node(id: number, lng: number, lat: number, power?: 'tower' | 'pole', extra: Record<string, string> = {}): OsmNode {
  return {
    id,
    lng,
    lat,
    timestamp: '2024-06-01T00:00:00Z',
    tags: power ? { power, ...extra } : extra,
  };
}

function way(id: number, nodeIds: number[], tags: Record<string, string>): OsmWay {
  return { id, nodeIds, tags, timestamp: '2023-04-15T00:00:00Z' };
}

function extract(nodes: OsmNode[], ways: OsmWay[]): OsmExtract {
  return {
    nodes: new Map(nodes.map((item) => [item.id, item])),
    ways,
    relations: [],
    osmBaseDate: '2026-12-11',
    endpoint: 'test',
  };
}

test('two towers on a 500 kV way become a lattice span with a shield wire', () => {
  const grid = assembleOsm(extract(
    [node(1, -105, 40, 'tower'), node(2, -105.005, 40, 'tower')],
    [way(9, [1, 2], { power: 'line', voltage: '500000' })],
  ), null);
  assert.equal(grid.towers.length, 2);
  assert.equal(grid.towers[0].kind, 'lattice');
  assert.equal(grid.towers[0].heightM, 55);
  assert.equal(grid.towers[0].heightEstimated, true);
  assert.equal(grid.spans.length, 1);
  assert.ok(grid.spans[0].shield1 != null);
  assert.equal(grid.spans[0].voltageKv, 500);
  assert.equal(grid.spans[0].sourceDate, '2023-04-15');
});

test('a line with no tower nodes does not invent a span', () => {
  const grid = assembleOsm(extract(
    [node(1, -105, 40), node(2, -105.004, 40)],
    [way(9, [1, 2], { power: 'line', voltage: '345000' })],
  ), null);
  assert.equal(grid.towers.length, 0);
  assert.equal(grid.spans.length, 0);
});

test('a gap longer than 1.5 km keeps the flat line instead of a catenary', () => {
  const grid = assembleOsm(extract(
    [node(1, -105, 40, 'tower'), node(2, -105.03, 40, 'tower')],
    [way(9, [1, 2], { power: 'line', voltage: '230000' })],
  ), null);
  assert.equal(grid.towers.length, 2);
  assert.equal(grid.spans.length, 0);
});

test('an OSM height tag is kept and a design tag overrides the voltage kind', () => {
  const grid = assembleOsm(extract(
    [node(1, -105, 40, 'tower', { height: '47', design: 'monopole' }), node(2, -105.004, 40, 'pole')],
    [way(9, [1, 2], { power: 'line', voltage: '500000' })],
  ), null);
  const tagged = grid.towers.find((tower) => tower.osmId === 1);
  const pole = grid.towers.find((tower) => tower.osmId === 2);
  assert.equal(tagged?.kind, 'monopole');
  assert.equal(tagged?.heightEstimated, false);
  assert.equal(tagged?.heightM, 47);
  assert.equal(pole, undefined);
  assert.equal(grid.spans.length, 0);
});

test('a wood pole is kept only when the OSM span is longer than 1.5 km', () => {
  const grid = assembleOsm(extract(
    [node(1, -105, 40, 'pole'), node(2, -105.02, 40, 'pole')],
    [way(9, [1, 2], { power: 'line', voltage: '69000' })],
  ), null);
  assert.equal(grid.towers.length, 2);
  assert.equal(grid.spans.length, 1);
  assert.ok(grid.spans[0].lengthM > 1500);
});

test('a plant polygon becomes a cooling-tower model only when the source says so', () => {
  const ring = [1, 2, 3, 4, 1];
  const nodes = [
    node(1, -112.87, 33.39),
    node(2, -112.86, 33.39),
    node(3, -112.86, 33.38),
    node(4, -112.87, 33.38),
  ];
  const nuclear = assembleOsm(extract(nodes, [way(5, ring, { power: 'plant', 'plant:source': 'nuclear', name: 'Palo Verde' })]), null);
  assert.equal(nuclear.plants.length, 1);
  assert.equal(nuclear.plants[0].model, 'cooling-tower');
  assert.equal(nuclear.plants[0].name, 'Palo Verde');
  const unknown = assembleOsm(extract(nodes, [way(5, ring, { power: 'plant', name: 'Untyped' })]), null);
  assert.equal(unknown.plants[0].model, null);
});

test('a voltage band that is off drops that line', () => {
  const grid = assembleOsm(extract(
    [node(1, -105, 40, 'tower'), node(2, -105.004, 40, 'tower')],
    [way(9, [1, 2], { power: 'line', voltage: '115000' })],
  ), { '100-229': false });
  assert.equal(grid.towers.length, 0);
  assert.equal(grid.spans.length, 0);
});
