import assert from 'node:assert/strict';
import { test } from 'node:test';
import extract from '../../data/places/longmont.json';
import { countByVoltage, placePower, type PlaceExtract } from './localExtract.ts';

const place = extract as unknown as PlaceExtract;

test('Longmont lamps are the OSM street_lamp nodes, and spans use real poles', () => {
  assert.equal(place.lamps.length, 183);
  const power = placePower(place, null);
  assert.equal(power.towers.filter((tower) => tower.power === 'tower').length, 170);
  assert.equal(power.towers.filter((tower) => tower.power === 'pole').length, 86);
  assert.ok(power.spans.length > 40);
  assert.equal(power.underground.length, 12);
  const counts = countByVoltage(place);
  assert.ok((counts['100-229']?.lines ?? 0) > 0);
  assert.ok((counts['230-344']?.lines ?? 0) > 0);
  assert.ok((counts['100-229']?.substations ?? 0) >= 5);
  assert.equal(power.spans.length, 241);
  assert.equal(power.unmapped.length, 22);
  assert.ok(place.bbox[2] >= -105.001, 'the extract reaches Union Reservoir');
  assert.ok(place.waterAreas.some((area) => area.name === 'Union Reservoir'));
});
