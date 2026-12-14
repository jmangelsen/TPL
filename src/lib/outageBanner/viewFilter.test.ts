import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nwsHitsView } from './viewFilter.ts';

const longmont = { west: -105.15, south: 40.14, east: -105.05, north: 40.19 };
const center = { lng: -105.1015, lat: 40.1672 };

const coastal: GeoJSON.Polygon = {
  type: 'Polygon',
  coordinates: [[[-78.5, 33.8], [-75.5, 33.8], [-75.5, 36.5], [-78.5, 36.5], [-78.5, 33.8]]],
};

const local: GeoJSON.Polygon = {
  type: 'Polygon',
  coordinates: [[[-105.12, 40.15], [-105.08, 40.15], [-105.08, 40.18], [-105.12, 40.18], [-105.12, 40.15]]],
};

test('a coastal flood watch is not local to Longmont', () => {
  assert.equal(nwsHitsView({ kind: 'nws', areas: [coastal] }, longmont, center), false);
});

test('a zone that covers the map center is local', () => {
  assert.equal(nwsHitsView({ kind: 'nws', areas: [local] }, longmont, center), true);
});

test('an alert with no geometry stays hidden', () => {
  assert.equal(nwsHitsView({ kind: 'nws', areas: [] }, longmont, center), false);
});

test('outages are not dropped by the weather viewport test', () => {
  assert.equal(nwsHitsView({ kind: 'outage', areas: [] }, longmont, center), true);
});
