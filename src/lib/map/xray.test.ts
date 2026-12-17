import assert from 'node:assert/strict';
import { test } from 'node:test';
import gas from '../../data/xray/eia-gas-front-range.json';
import extract from '../../data/places/longmont.json';
import { VOLTAGE_TIERS } from '../gridStyle.ts';
import { BASEMAP_WATER, BASEMAP_WATERWAY } from '../terrain/cityStyle.ts';
import { PLANNING_NOTE, showsPlanningTag } from './labels.ts';
import {
  XRAY_DISCLAIMER,
  XRAY_GAS_HEX,
  XRAY_MODE_LABEL,
  XRAY_PLANT_HEX,
  XRAY_POWER_HEX,
  belowSurface,
  dashSegments,
  isBuriedPower,
  isGasTransmission,
  isWaterPlant,
  lineHitsBox,
  longHaulFiberPublic,
  setXray,
  waterMainsPublic,
  xrayBuildingColor,
  xrayOn,
} from './xray.ts';
import type { PlaceExtract } from '../places/localExtract.ts';

const place = extract as unknown as PlaceExtract;
const CITY: [number, number, number, number] = [-105.2, 40.12, -105.0, 40.22];

test('X-Ray starts off, and a building color is unchanged until it is on', () => {
  setXray(false);
  assert.equal(xrayOn(), false);
  assert.equal(XRAY_MODE_LABEL, 'X-Ray Mode');
  const roof: [number, number, number, number] = [210, 206, 198, 255];
  assert.equal(xrayBuildingColor(roof), roof);
  setXray(true);
  try {
    const dim = xrayBuildingColor(roof);
    assert.ok(dim[3] < roof[3]);
    assert.equal(dim[0], roof[0]);
  } finally {
    setXray(false);
  }
});

test('the excavation tag stays off overhead and 69 kV and above', () => {
  const cables = place.powerWays.filter((way) => way.power === 'cable');
  assert.equal(cables.length, 12);
  assert.ok(cables.every((way) => !isBuriedPower(way)));
  assert.ok(cables.every((way) => !showsPlanningTag(way)));
  assert.equal(place.powerWays.filter((way) => isBuriedPower(way)).length, 0);
  assert.equal(isBuriedPower({ power: 'cable', location: 'underground', voltage: '13000', geom: [[-105.1, 40.16], [-105.09, 40.16]] }), true);
  assert.equal(isBuriedPower({ power: 'line', location: 'underground', voltage: '115000', geom: [[-105.1, 40.16], [-105.09, 40.16]] }), false);
  assert.equal(isBuriedPower({ power: 'line', location: 'overhead', voltage: '13000', geom: [[-105.1, 40.16], [-105.09, 40.16]] }), false);
  assert.equal(PLANNING_NOTE, 'planning only, not for excavation');
  assert.ok(!XRAY_DISCLAIMER.toLowerCase().includes('call before you dig'));
  assert.ok(XRAY_DISCLAIMER.includes('811'));
});

test('gas is interstate only, and none of it crosses Longmont', () => {
  assert.equal(isGasTransmission({ typepipe: 'Gathering' }), false);
  assert.equal(isGasTransmission({ typepipe: 'Interstate' }), true);
  assert.equal(isGasTransmission({ typepipe: '' }), false);
  const features = (gas as unknown as { features: { properties: { typepipe: string }; geometry: { coordinates: [number, number][] } }[] }).features;
  assert.equal(features.length, 4);
  assert.ok(features.every((feature) => isGasTransmission(feature.properties)));
  const inside = features.filter((feature) => lineHitsBox(feature.geometry.coordinates, CITY));
  assert.equal(inside.length, 0);
  const dashes = dashSegments(features[2].geometry.coordinates, 40, 16);
  assert.ok(dashes.length >= 1);
  for (const run of dashes) {
    for (const point of run) {
      const [a, b] = features[2].geometry.coordinates;
      const span = b[0] - a[0];
      const t = span === 0 ? 0 : (point[0] - a[0]) / span;
      assert.ok(t >= -0.001 && t <= 1.001);
      const lat = a[1] + (b[1] - a[1]) * Math.min(1, Math.max(0, t));
      assert.ok(Math.abs(point[1] - lat) < 1e-9);
    }
  }
});

test('plants stay, and water mains and long-haul fiber are not in the layer', () => {
  const plants = place.utilities.filter((site) => isWaterPlant(site));
  assert.equal(plants.length, 4);
  assert.equal(plants.filter((site) => site.name === 'Wade Gaddis Water Treatment Plant').length, 1);
  assert.equal(waterMainsPublic(), false);
  assert.equal(longHaulFiberPublic(), false);
  assert.equal(belowSurface(1517, 1), 1513);
  const banned = new Set([
    ...VOLTAGE_TIERS.map((tier) => tier.color.toLowerCase()),
    '#7a8490',
    '#9aa6b4',
    BASEMAP_WATER.toLowerCase(),
    BASEMAP_WATERWAY.toLowerCase(),
  ]);
  for (const hex of [XRAY_POWER_HEX, XRAY_GAS_HEX, XRAY_PLANT_HEX]) {
    assert.equal(banned.has(hex.toLowerCase()), false, hex);
  }
  assert.notEqual(XRAY_POWER_HEX, XRAY_GAS_HEX);
});
