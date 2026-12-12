import assert from 'node:assert/strict';
import { test } from 'node:test';
import { offsetMeters } from './geo';
import { uncoveredLines } from './lineMask';
import { panelMesh, panelsInRing } from './solarPanels';
import { conductorPixels, conductorWorldMeters } from './deckLayers';
import { detailFade, flatLinesHidden } from './lod';
import { conductorRgba, voltageRgba } from './styleAdapter';
import { measureRing, roleOf, structurePadRing, structuresForPlant, type FootprintHit } from './structures';
import { intersectionAreaM2 } from '../clash/geometry';
import type { LngLat } from './geo';

function ringAround(lng: number, lat: number, eastM: number, northM: number): LngLat[] {
  const nw = offsetMeters(lng, lat, -eastM, northM);
  const ne = offsetMeters(lng, lat, eastM, northM);
  const se = offsetMeters(lng, lat, eastM, -northM);
  const sw = offsetMeters(lng, lat, -eastM, -northM);
  return [nw, ne, se, sw, nw];
}

test('chimneys and cooling towers are structures and generators are not', () => {
  assert.equal(roleOf({ man_made: 'chimney' }), 'stack');
  assert.equal(roleOf({ man_made: 'cooling_tower' }), 'cooling');
  assert.equal(roleOf({ power: 'substation' }), 'switch');
  assert.equal(roleOf({ power: 'generator' }), null);
  assert.equal(roleOf({ power: 'plant' }), null);
  assert.equal(roleOf({ man_made: 'tower' }), null);
  assert.equal(roleOf({ building: 'industrial' }), 'hall');
});

test('a coal plant without footprints still gets a typed kit inside the ring', () => {
  const centroid: LngLat = [-104.5782, 38.2076];
  const ring = ringAround(centroid[0], centroid[1], 500, 600);
  const rows = structuresForPlant({
    id: 'comanche',
    tech: 'Coal',
    centroid,
    rings: [ring],
    widthM: 1000,
    depthM: 1200,
  }, []);
  const roles = new Set(rows.map((row) => row.role));
  for (const role of ['boiler', 'stack', 'cooling', 'coal', 'switch']) {
    assert.ok(roles.has(role as 'stack'), role);
  }
  assert.ok(rows.filter((row) => row.role === 'stack').length >= 2);
  for (const row of rows) {
    assert.ok(row.lng > ring[0][0] && row.lng < ring[1][0]);
    assert.ok(row.lat < ring[0][1] && row.lat > ring[2][1]);
  }
});

test('a second stack does not sit on the fallback stack', () => {
  const centroid: LngLat = [-104.578, 38.2094];
  const east = offsetMeters(centroid[0], centroid[1], 80, 0);
  const ring = ringAround(east[0], east[1], 70, 120);
  const rows = structuresForPlant({
    id: 'narrow',
    tech: 'Coal',
    centroid,
    rings: [ring],
    widthM: 200,
    depthM: 240,
  }, []);
  const stacks = rows.filter((row) => row.role === 'stack');
  assert.equal(stacks.length, 2);
  const apart = Math.hypot(
    (stacks[0].lng - stacks[1].lng) * 111320 * Math.cos((centroid[1] * Math.PI) / 180),
    (stacks[0].lat - stacks[1].lat) * 110540,
  );
  assert.ok(apart > 20, String(apart));
});

test('an industrial building inside the plant is kept and a generator is dropped', () => {
  const centroid: LngLat = [-104.5782, 38.2076];
  const ring = ringAround(centroid[0], centroid[1], 400, 400);
  const chimney = offsetMeters(centroid[0], centroid[1], 20, 30);
  const generator = offsetMeters(centroid[0], centroid[1], -20, -30);
  const hits: FootprintHit[] = [
    { id: 'stack', tags: { man_made: 'chimney', height: '150' }, ring: ringAround(chimney[0], chimney[1], 8, 8), lng: chimney[0], lat: chimney[1] },
    { id: 'gen', tags: { power: 'generator' }, ring: ringAround(generator[0], generator[1], 12, 12), lng: generator[0], lat: generator[1] },
  ];
  const rows = structuresForPlant({
    id: 'comanche',
    tech: 'Coal',
    centroid,
    rings: [ring],
    widthM: 800,
    depthM: 800,
  }, hits);
  assert.ok(rows.some((row) => row.id.includes('stack') && row.role === 'stack'));
  assert.equal(rows.some((row) => row.id.includes('gen')), false);
});

test('a long east-west footprint keeps its length along the heading', () => {
  const ring = ringAround(-104.58, 38.21, 60, 10);
  const metrics = measureRing(ring);
  assert.ok(metrics);
  assert.ok(metrics.widthM > metrics.depthM * 3);
  assert.ok(Math.abs(Math.abs(metrics.headingDeg) - 90) < 8);
});

test('a chimney is painted only when the colour tag says red and white', () => {
  const centroid: LngLat = [-104.5782, 38.2076];
  const ring = ringAround(centroid[0], centroid[1], 400, 400);
  const chimney = offsetMeters(centroid[0], centroid[1], 20, 30);
  const hits: FootprintHit[] = [
    { id: 'plain', tags: { man_made: 'chimney', height: '154', material: 'concrete' }, ring: ringAround(chimney[0], chimney[1], 6, 6), lng: chimney[0], lat: chimney[1] },
    { id: 'marked', tags: { man_made: 'chimney', height: '80', colour: 'red;white' }, ring: ringAround(chimney[0], chimney[1], 12, 6), lng: chimney[0], lat: chimney[1] },
  ];
  const rows = structuresForPlant({
    id: 'stacks',
    tech: 'Coal',
    centroid,
    rings: [ring],
    widthM: 800,
    depthM: 800,
  }, hits);
  const plain = rows.find((row) => row.id.endsWith('plain'));
  const marked = rows.find((row) => row.id.endsWith('marked'));
  assert.equal(plain?.painted, false);
  assert.equal(marked?.painted, true);
});

test('HIFLD segments under a tower span are hidden', () => {
  const span: LngLat[] = [[-104.58, 38.20], [-104.57, 38.21]];
  const covered: LngLat[] = [[-104.5801, 38.2001], [-104.5701, 38.2101]];
  const open: LngLat[] = [[-104.40, 38.20], [-104.39, 38.20]];
  const kept = uncoveredLines([covered, open], [span]);
  assert.equal(kept.length, 1);
  assert.equal(kept[0][0][0], open[0][0]);
});

test('solar rows tilt the north edge up and leave a gap', () => {
  const mesh = panelMesh();
  const north = mesh.positions[2 * 3 + 2];
  const south = mesh.positions[2];
  assert.ok(north > south + 0.4);
  const ring = ringAround(-104.5, 38.2, 40, 30);
  const panels = panelsInRing(ring, () => 1400);
  assert.ok(panels.length > 4);
  const lats = [...new Set(panels.map((row) => row.position[1].toFixed(5)))];
  assert.ok(lats.length >= 2);
});

test('conductor world width stays a thin meter span', () => {
  assert.ok(conductorWorldMeters(3.4) <= 1.6);
  assert.ok(conductorWorldMeters(1.8) >= 0.45);
});

test('conductor pixels stay thin and shrink as the camera pulls back', () => {
  const close = conductorPixels(4.2, 38.2, 16.5);
  const far = conductorPixels(4.2, 38.2, 13.5);
  assert.ok(close >= 2 && close <= 5);
  assert.ok(far < close);
  assert.ok(far >= 1.15 && far <= 2);
});

test('flat lines stay up until a smoothed chord or seated span is drawing', () => {
  assert.equal(flatLinesHidden(true, false), false);
  assert.equal(flatLinesHidden(true, true), true);
  assert.equal(flatLinesHidden(false, true), false);
  assert.equal(flatLinesHidden(true, true, true), false);
  assert.equal(flatLinesHidden(true, true, false, 11), false);
  assert.equal(flatLinesHidden(true, true, false, 12), true);
  assert.ok(detailFade(10.9) === 0);
  assert.ok(detailFade(11) > 0.3 && detailFade(11) < 0.5);
  assert.equal(detailFade(12), 1);
});

test('a synthetic kit piece does not land on an existing structure pad', () => {
  const centroid: LngLat = [-104.88, 40.09];
  const ring = ringAround(centroid[0], centroid[1], 400, 400);
  const coolingAt = offsetMeters(centroid[0], centroid[1], 70, -10);
  const subRing = ringAround(coolingAt[0], coolingAt[1], 36, 32);
  const hits: FootprintHit[] = [{
    id: 'sub',
    tags: { power: 'substation' },
    ring: subRing,
    lng: coolingAt[0],
    lat: coolingAt[1],
  }];
  const rows = structuresForPlant({
    id: 'plant',
    tech: 'Coal',
    centroid,
    rings: [ring],
    widthM: 800,
    depthM: 800,
  }, hits);
  const sub = rows.find((row) => row.id.endsWith('sub'));
  assert.ok(sub);
  const subPad = structurePadRing(sub);
  for (const row of rows) {
    if (row === sub) continue;
    const area = intersectionAreaM2(subPad, structurePadRing(row));
    assert.ok(area <= 40, `${row.role} overlaps the substation by ${area}`);
  }
});

test('realistic conductors are dark metal with only a faint voltage tint', () => {
  const metal = conductorRgba(345);
  const paint = voltageRgba(345, 255);
  assert.ok(metal[0] < 90 && metal[1] < 90 && metal[2] < 100);
  assert.ok(Math.abs(metal[0] - paint[0]) > 40);
});
