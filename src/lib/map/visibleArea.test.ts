import test from 'node:test';
import assert from 'node:assert/strict';
import { daylightAllowed, nadirGroundSqMi, presetShowsDaylight, ringAreaSqMi, visibleGroundFromGrid } from './visibleArea.ts';

test('daylight needs more than 150 square miles of ground', () => {
  assert.equal(daylightAllowed(150), false);
  assert.equal(daylightAllowed(150.01), true);
  assert.equal(daylightAllowed(null), false);
  assert.equal(daylightAllowed(Number.NaN), false);
});

test('a desktop nadir crosses 150 square miles between city and regional zoom', () => {
  const city = nadirGroundSqMi(40.17, 13, 1440, 900);
  const region = nadirGroundSqMi(40.17, 8.2, 1440, 900);
  assert.ok(city < 150, `city nadir ${city.toFixed(1)}`);
  assert.ok(region > 150, `regional nadir ${region.toFixed(1)}`);
});

test('a pitched horizon sample is not counted as ground', () => {
  const center = { lng: -105.1, lat: 40.16 };
  const south = [
    { lng: -105.12, lat: 40.14 },
    { lng: -105.08, lat: 40.14 },
  ];
  const mid = [
    { lng: -105.13, lat: 40.17 },
    { lng: -105.07, lat: 40.17 },
  ];
  const horizon = [
    { lng: -107.2, lat: 41.4 },
    { lng: -103.0, lat: 41.4 },
  ];
  const area = visibleGroundFromGrid(center, [south, mid, horizon]);
  assert.ok(area != null && area < 80, `horizon dropped, area ${area}`);
});

test('a closed ground ring reports its area', () => {
  const center = { lng: -105, lat: 40 };
  const ring = [
    { lng: -105.05, lat: 39.97 },
    { lng: -104.95, lat: 39.97 },
    { lng: -104.95, lat: 40.03 },
    { lng: -105.05, lat: 40.03 },
  ];
  const area = ringAreaSqMi(center, ring);
  assert.ok(area != null && area > 20 && area < 40, `ring ${area}`);
});

test('night and a night hour are not daylight presets', () => {
  assert.equal(presetShowsDaylight('night', 12), false);
  assert.equal(presetShowsDaylight('hour', 2), false);
  assert.equal(presetShowsDaylight('hour', 14), true);
  assert.equal(presetShowsDaylight('day', 12), true);
  assert.equal(presetShowsDaylight('dusk', 18), true);
  assert.equal(presetShowsDaylight('now', 12), true);
});
