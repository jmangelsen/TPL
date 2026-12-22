import test from 'node:test';
import assert from 'node:assert/strict';
import type { PlacePower } from './localExtract.ts';
import type { SpanDraft, TowerDraft } from '../grid3d/assemble.ts';
import { isLocalDistributionSpan, seatMappedStructures, structureAlpha } from './placeStructures.ts';

function tower(id: string, power: 'tower' | 'pole', kind: TowerDraft['kind'], lng: number, kv: number | null): TowerDraft {
  return {
    id, osmId: Number(id.replace(/\D/g, '')) || 1, lng, lat: 40.16, power, kind,
    heightM: power === 'tower' ? 42 : 14, heightEstimated: true, voltageKv: kv, design: null, sourceDate: '2026-12-14',
  };
}

function span(id: string, a: TowerDraft, b: TowerDraft, kv: number | null, lengthM: number): SpanDraft {
  return {
    id, wayId: 1, path: [[a.lng, a.lat], [b.lng, b.lat]], lengthM, voltageKv: kv, sourceDate: '2026-12-14',
    h1: a.heightM * 0.85, h2: b.heightM * 0.85, shield1: kv != null && kv >= 200 ? a.heightM : null,
    shield2: kv != null && kv >= 200 ? b.heightM : null, spacingM: 8,
    kindA: a.kind, kindB: b.kind,
  };
}

test('mapped transmission towers are seated and distribution poles are not duplicated', () => {
  const west = tower('t1', 'tower', 'lattice', -105.11, 230);
  const east = tower('t2', 'tower', 'lattice', -105.10, 230);
  const poleA = tower('p1', 'pole', 'monopole', -105.09, 13);
  const poleB = tower('p2', 'pole', 'monopole', -105.089, 13);
  const lone = tower('t3', 'tower', 'lattice', -105.08, null);
  const power: PlacePower = {
    towers: [west, east, poleA, poleB, lone],
    spans: [
      span('s230', west, east, 230, 1800),
      span('s13', poleA, poleB, 13, 80),
    ],
    unmapped: [],
    underground: [],
  };
  assert.equal(isLocalDistributionSpan(power.spans[1]), true);
  assert.equal(isLocalDistributionSpan(power.spans[0]), false);
  const seated = seatMappedStructures(power, () => 1600, [-105.1, 40.16]);
  const ids = seated.structures.map((row) => row.id).sort();
  assert.deepEqual(ids, ['t1', 't2', 't3']);
  assert.ok(seated.structures.every((row) => row.scale > 0 && row.position[2] === 1600));
  assert.ok(seated.wires.length >= 2, 'the transmission span keeps its conductors');
  assert.equal(seated.structures.length, 3);
  const missing = seatMappedStructures(power, () => null, [-105.1, 40.16]);
  assert.equal(missing.structures.length, 0);
  assert.ok(structureAlpha(0) > structureAlpha(40_000));
  assert.ok(structureAlpha(80_000) > 80);
});

test('a grid tower covers the same mapped point and leaves a distant tower', async () => {
  const { nearDrawnGridTower, setDrawnGridTowers } = await import('../grid3d/towerCover.ts');
  setDrawnGridTowers([[-105.1, 40.16]]);
  assert.equal(nearDrawnGridTower(-105.1, 40.16), true);
  assert.equal(nearDrawnGridTower(-105.10002, 40.16), true);
  // About 12 m east: the Ken Pratt junction pair sits this far apart.
  assert.equal(nearDrawnGridTower(-105.10014, 40.16), true);
  assert.equal(nearDrawnGridTower(-105.09, 40.16), false);
  setDrawnGridTowers([]);
});
