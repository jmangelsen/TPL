import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SpanDraft } from './assemble';
import { guardSpanClearance, seatConductor } from './conductors';
import { haversineM, offsetMeters } from './geo';

function spanBetween(start: [number, number], end: [number, number]): SpanDraft {
  return {
    id: 'span',
    wayId: 1,
    path: [start, end],
    lengthM: haversineM(start, end),
    voltageKv: 345,
    sourceDate: null,
    h1: 28,
    h2: 28,
    shield1: 34,
    shield2: 34,
    spacingM: 9,
    kindA: 'lattice',
    kindB: 'lattice',
  };
}

test('flat ground does not grow an extra tower', () => {
  const start: [number, number] = [-105, 39.7];
  const end = offsetMeters(start[0], start[1], 800, 0);
  const span = spanBetween(start, end);
  const guarded = guardSpanClearance(span, () => 1500);
  assert.equal(guarded.towers.length, 0);
  assert.equal(guarded.spans.length, 1);
});

test('a chord that cuts a ridge gains a tower and the pieces clear the ground', () => {
  const start: [number, number] = [-105, 39.7];
  const end = offsetMeters(start[0], start[1], 900, 0);
  const span = spanBetween(start, end);
  const mid = (start[0] + end[0]) / 2;
  const terrain = (lng: number, _lat: number) => {
    const dx = (lng - mid) * 111320 * Math.cos((39.7 * Math.PI) / 180);
    return 1000 + 90 * Math.exp(-(dx * dx) / (70 * 70));
  };
  const bare = seatConductor(span, terrain);
  assert.ok(bare);
  let cut = 0;
  for (const [lng, lat, z] of bare.centerPath) {
    cut = Math.max(cut, terrain(lng, lat) + 6 - z);
  }
  assert.ok(cut > 20, String(cut));
  const guarded = guardSpanClearance(span, terrain);
  assert.ok(guarded.towers.length >= 1);
  assert.ok(guarded.spans.length >= 2);
  let worst = 0;
  for (const piece of guarded.spans) {
    const built = seatConductor(piece, terrain);
    assert.ok(built);
    for (const [lng, lat, z] of built.centerPath) {
      worst = Math.max(worst, terrain(lng, lat) + 6 - z);
    }
  }
  assert.ok(worst < 1, String(worst));
});
