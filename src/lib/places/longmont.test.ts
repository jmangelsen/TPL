import assert from 'node:assert/strict';
import { test } from 'node:test';
import extract from '../../data/places/longmont.json';
import { showsPlanningTag } from '../map/labels.ts';
import { parseVoltageKv } from '../grid3d/voltage.ts';
import { countByVoltage, placePower, type PlaceExtract } from './localExtract.ts';

const place = extract as unknown as PlaceExtract;

test('Longmont lamps are the OSM street_lamp nodes, and spans use real poles', () => {
  assert.equal(place.lamps.length, 183);
  const power = placePower(place, null);
  assert.equal(power.towers.filter((tower) => tower.power === 'tower').length, 170);
  assert.ok(power.spans.length > 40);
  assert.equal(power.underground.length, 0, '115/230 kV cables are the overhead corridor, not a buried circuit');
  const cables = place.powerWays.filter((way) => way.power === 'cable');
  assert.equal(cables.length, 12);
  assert.ok(cables.every((way) => !showsPlanningTag(way)));
  assert.ok(cables.every((way) => (parseVoltageKv(way.voltage) ?? 0) >= 69));
  const counts = countByVoltage(place);
  assert.ok((counts['100-229']?.lines ?? 0) > 0);
  assert.ok((counts['230-344']?.lines ?? 0) > 0);
  assert.ok((counts['100-229']?.substations ?? 0) >= 5);
  for (const span of power.spans) {
    const a = power.towers.find((tower) => span.id.includes(String(tower.osmId)));
    if (a?.power === 'pole') assert.ok(span.lengthM >= 1500, 'a drawn pole span is at least 1.5 km');
  }
  assert.ok(power.unmapped.length >= 22, 'lines without a kept structure stay unmapped');
  assert.ok(place.bbox[2] >= -105.001, 'the extract reaches Union Reservoir');
  assert.ok(place.waterAreas.some((area) => area.name === 'Union Reservoir'));
});
