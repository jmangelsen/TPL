import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadThresholds } from '../clash/config';
import type { SpanDraft, TowerDraft } from './assemble';
import { haversineM, offsetMeters } from './geo';
import { COLOCATED_TOWER_M, mergeColocatedTowers } from './towerMerge';

function tower(id: string, lng: number, lat: number, kv = 230): TowerDraft {
  return {
    id,
    osmId: 1,
    lng,
    lat,
    power: 'tower',
    kind: 'lattice',
    heightM: 40,
    heightEstimated: false,
    voltageKv: kv,
    design: null,
    sourceDate: null,
  };
}

function span(id: string, a: TowerDraft, b: TowerDraft): SpanDraft {
  const path: [number, number][] = [[a.lng, a.lat], [b.lng, b.lat]];
  return {
    id,
    wayId: 1,
    path,
    lengthM: haversineM(path[0], path[1]),
    voltageKv: Math.max(a.voltageKv ?? 0, b.voltageKv ?? 0),
    sourceDate: null,
    h1: 30,
    h2: 30,
    shield1: null,
    shield2: null,
    spacingM: 8,
    kindA: 'lattice',
    kindB: 'lattice',
  };
}

test('merge distance matches the clash tower threshold', () => {
  assert.equal(COLOCATED_TOWER_M, loadThresholds().towerOverlapM);
});

test('two corridor towers become one structure and the short span drops', () => {
  const a = tower('a', -105, 39.7, 345);
  const bAt = offsetMeters(a.lng, a.lat, 8, 0);
  const b = tower('b', bAt[0], bAt[1], 230);
  const cAt = offsetMeters(a.lng, a.lat, 400, 0);
  const c = tower('c', cAt[0], cAt[1], 230);
  const merged = mergeColocatedTowers([a, b, c], [span('ab', a, b), span('ac', a, c), span('bc', b, c)]);
  assert.equal(merged.merged, 1);
  assert.equal(merged.towers.length, 2);
  assert.ok(merged.towers.some((row) => row.id === 'a'));
  assert.equal(merged.spans.length, 2);
  for (const piece of merged.spans) {
    assert.equal(piece.path[0][0], a.lng);
    assert.ok(haversineM(piece.path[0], piece.path[piece.path.length - 1]) > 300);
  }
});

test('a 13 m east-west pair at the north edge of the grid still merges', () => {
  const cell = COLOCATED_TOWER_M / 111320;
  const lng = cell * 40 - 1e-8;
  const a = tower('a', lng, 49);
  const bAt = offsetMeters(a.lng, a.lat, 13.5, 0);
  const b = tower('b', bAt[0], bAt[1]);
  const merged = mergeColocatedTowers([a, b], [span('ab', a, b)]);
  assert.equal(merged.merged, 1);
  assert.equal(merged.towers.length, 1);
  assert.equal(merged.spans.length, 0);
});

test('towers farther than the merge distance stay separate', () => {
  const a = tower('a', -105, 39.7);
  const bAt = offsetMeters(a.lng, a.lat, 30, 0);
  const b = tower('b', bAt[0], bAt[1]);
  const merged = mergeColocatedTowers([a, b], [span('ab', a, b)]);
  assert.equal(merged.merged, 0);
  assert.equal(merged.towers.length, 2);
  assert.equal(merged.spans.length, 1);
});

test('a line of towers spaced along the corridor does not collapse', () => {
  const origin: [number, number] = [-105, 39.7];
  const rows: TowerDraft[] = [];
  let at = origin;
  for (let i = 0; i < 6; i++) {
    rows.push(tower(`t${i}`, at[0], at[1]));
    at = offsetMeters(at[0], at[1], 80, 0);
  }
  const spans = rows.slice(1).map((row, index) => span(`s${index}`, rows[index], row));
  const merged = mergeColocatedTowers(rows, spans);
  assert.equal(merged.merged, 0);
  assert.equal(merged.towers.length, 6);
  assert.equal(merged.spans.length, 5);
});
