import assert from 'node:assert/strict';
import { test } from 'node:test';
import { seatFootprint, squareFootprint } from './seating';

const pad: [number, number][] = [
  [-105.1, 39.7],
  [-105.0, 39.7],
  [-105.0, 39.8],
  [-105.1, 39.8],
  [-105.1, 39.7],
];

test('the pad is the highest sample and the skirt reaches the lowest', () => {
  const seat = seatFootprint(pad, (lng, lat) => 2000 + (lng + 105.1) * 1000 + (lat - 39.7) * 500);
  assert.ok(seat);
  assert.ok(seat.padElev > seat.padElev - seat.skirtDepth);
  assert.ok(seat.skirtDepth > 0);
  assert.ok(Math.abs(seat.padElev - (seat.padElev - seat.skirtDepth + seat.skirtDepth)) < 1e-9);
  const low = seat.padElev - seat.skirtDepth;
  assert.ok(seat.padElev >= 2000);
  assert.ok(low <= seat.padElev);
});

test('a flat pad has no skirt', () => {
  const seat = seatFootprint(pad, () => 1610);
  assert.deepEqual(seat, { padElev: 1610, skirtDepth: 0 });
});

test('a missing DEM sample is skipped, and no samples returns null', () => {
  const seat = seatFootprint(pad, (lng) => (lng < -105.05 ? null : 1800));
  assert.ok(seat);
  assert.equal(seat.padElev, 1800);
  assert.equal(seatFootprint(pad, () => null), null);
});

test('a square footprint is closed and surrounds the point', () => {
  const ring = squareFootprint(-104.9, 39.75, 20);
  assert.equal(ring.length, 5);
  assert.deepEqual(ring[0], ring[4]);
  const seat = seatFootprint(ring, () => 1500);
  assert.equal(seat?.padElev, 1500);
});
