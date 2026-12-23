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
  let shortPoles = 0;
  for (const span of power.spans) {
    const a = power.towers.find((tower) => span.id.includes(String(tower.osmId)));
    if (a?.power !== 'pole') continue;
    assert.ok(span.lengthM >= 12 && span.lengthM <= 8000, 'a Longmont pole span stays on a real pole');
    if (span.lengthM < 1500) shortPoles += 1;
  }
  assert.ok(shortPoles > 0, 'distribution spans under 1.5 km are kept for Longmont');
  assert.ok(power.unmapped.length >= 1, 'a line with no mapped structure stays unmapped');
  const harvardGap = power.unmapped.find((line) => line.id === 1377704368);
  assert.ok(harvardGap, 'the Harvard corridor has no OSM towers, so the cable stays unmapped');
  assert.ok((harvardGap?.voltageKv ?? 0) >= 115);
  assert.ok(harvardGap?.path.some((point) => point[1] > 40.175 && point[1] < 40.188));
  assert.ok(place.bbox[2] >= -105.001, 'the extract reaches Union Reservoir');
  assert.ok(place.waterAreas.some((area) => area.name === 'Union Reservoir'));
});
