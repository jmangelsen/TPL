import assert from 'node:assert/strict';
import test from 'node:test';
import { intersectionAreaM2 } from './geometry';
import { squareFootprint } from '../seating';
import { offsetMeters } from '../grid3d/geo';
import { loadThresholds } from './config';
import {
  assetOverlapClash,
  clearanceClashes,
  lineVolumeClashes,
  planCrossClashes,
  structureOverlapClash,
  terrainClashes,
  towerFootprintClash,
  towerOverlapClash,
  towerWaterClash,
} from './detect';

const cfg = loadThresholds();
const state = 'CO';

const flat = (lng: number, lat: number, size = 0.0004): [number, number][] => [
  [lng - size, lat - size],
  [lng + size, lat - size],
  [lng + size, lat + size],
  [lng - size, lat + size],
  [lng - size, lat - size],
];

test('terrain cut and gap, and a seated pad stays clean', () => {
  const ring = flat(-105, 39.7);
  const cut = terrainClashes({
    id: 'hall', kind: 'hall', ring, floorZ: 1600, skirtBottom: 1599, terrain: () => 1604, state, cfg,
  });
  assert.ok(cut.some((clash) => clash.type === 'terrain-cut' && clash.link.includes('cam=')));
  const gap = terrainClashes({
    id: 'hall', kind: 'hall', ring, floorZ: 1610, skirtBottom: 1608, terrain: () => 1600, state, cfg,
  });
  assert.ok(gap.some((clash) => clash.type === 'terrain-gap'));
  const clean = terrainClashes({
    id: 'hall', kind: 'hall', ring, floorZ: 1600.2, skirtBottom: 1599.5, terrain: () => 1600, state, cfg,
  });
  assert.equal(clean.length, 0);
});

test('conductor clearance and a wire under the terrain', () => {
  const low = clearanceClashes({
    id: 'span',
    state,
    cfg,
    samples: [{ lng: -105, lat: 39.7, z: 1602, ground: 1600 }],
  });
  assert.equal(low[0]?.type, 'line-clearance');
  assert.ok(low[0].link.startsWith('/map?cam='));
  const buried = clearanceClashes({
    id: 'span',
    state,
    cfg,
    samples: [{ lng: -105, lat: 39.7, z: 1590, ground: 1600 }],
  });
  assert.ok(buried.some((clash) => clash.type === 'line-below-terrain'));
  assert.equal(buried.some((clash) => clash.type === 'line-clearance'), false);
  const clear = clearanceClashes({
    id: 'span', state, cfg, samples: [{ lng: -105, lat: 39.7, z: 1612, ground: 1600 }],
  });
  assert.equal(clear.length, 0);
});

test('a wire through a hall is a clash and a substation tap is not', () => {
  const hall = { id: 'hall', kind: 'hall', ring: flat(-105, 39.7, 0.001), floorZ: 1600, roofZ: 1630 };
  const samples = [
    { lng: -105.002, lat: 39.7, z: 1610, ground: 1600 },
    { lng: -105, lat: 39.7, z: 1610, ground: 1600 },
    { lng: -104.998, lat: 39.7, z: 1610, ground: 1600 },
  ];
  const hit = lineVolumeClashes({ id: 'span', samples, volumes: [hall], state, cfg });
  assert.equal(hit[0]?.type, 'line-structure');
  const above = lineVolumeClashes({
    id: 'span',
    samples: samples.map((sample) => ({ ...sample, z: 1680 })),
    volumes: [hall],
    state,
    cfg,
  });
  assert.equal(above.length, 0);
  const yard = { ...hall, id: 'yard', kind: 'substation', substation: true, roofZ: 1604 };
  const tap = lineVolumeClashes({
    id: 'span',
    samples: [
      { lng: -105, lat: 39.7, z: 1602, ground: 1600 },
      { lng: -104.99, lat: 39.7, z: 1620, ground: 1600 },
    ],
    volumes: [yard],
    state,
    cfg,
  });
  assert.equal(tap.length, 0);
});

test('HIFLD plan crossing flags a building and skips a substation end', () => {
  const building = { id: 'b', kind: 'building', ring: flat(-105, 39.7, 0.001), floorZ: 0, roofZ: 12 };
  const cross = planCrossClashes({
    id: 'hifld:1',
    path: [[-105.01, 39.7], [-104.99, 39.7]],
    volumes: [building],
    state,
    cfg,
  });
  assert.equal(cross.length, 1);
  assert.ok(cross[0].link.includes('grid=realistic'));
  const miss = planCrossClashes({
    id: 'hifld:2',
    path: [[-104.9, 39.7], [-104.8, 39.7]],
    volumes: [building],
    state,
    cfg,
  });
  assert.equal(miss.length, 0);
  const tap = planCrossClashes({
    id: 'hifld:3',
    path: [[-105, 39.7], [-104.99, 39.7]],
    volumes: [{ ...building, id: 'yard', substation: true }],
    state,
    cfg,
  });
  assert.equal(tap.length, 0);
});

test('towers inside a footprint, on water, and on top of each other', () => {
  const hall = { id: 'hall', kind: 'hall', ring: flat(-105, 39.7, 0.002), floorZ: 1600, roofZ: 1620 };
  const inside = towerFootprintClash({ id: 't1', lng: -105, lat: 39.7, volumes: [hall], state, cfg });
  assert.equal(inside?.type, 'tower-in-footprint');
  const yard = { ...hall, substation: true };
  assert.equal(towerFootprintClash({ id: 't1', lng: -105, lat: 39.7, volumes: [yard], state, cfg }), null);
  const outside = towerFootprintClash({ id: 't1', lng: -104.9, lat: 39.7, volumes: [hall], state, cfg });
  assert.equal(outside, null);

  const wet = towerWaterClash({
    id: 't1', lng: -105, lat: 39.7, water: [flat(-105, 39.7, 0.01)], rivers: [], riverM: 18, state, cfg,
  });
  assert.equal(wet?.type, 'tower-on-water');
  const dry = towerWaterClash({
    id: 't1', lng: -104, lat: 39, water: [flat(-105, 39.7, 0.01)], rivers: [], riverM: 18, state, cfg,
  });
  assert.equal(dry, null);
  const river = towerWaterClash({
    id: 't1', lng: -105, lat: 39.7, water: [], rivers: [[[-105.001, 39.7], [-104.999, 39.7]]], riverM: 18, state, cfg,
  });
  assert.equal(river?.type, 'tower-on-water');

  const close = towerOverlapClash({
    a: { id: 'a', lng: -105, lat: 39.7 },
    b: { id: 'b', lng: -105.00005, lat: 39.7 },
    state,
    cfg,
  });
  assert.equal(close?.type, 'tower-overlap');
  const apart = towerOverlapClash({
    a: { id: 'a', lng: -105, lat: 39.7 },
    b: { id: 'b', lng: -104.99, lat: 39.7 },
    state,
    cfg,
  });
  assert.equal(apart, null);
});

test('turbines and solar against buildings and roads, and structure overlap', () => {
  const ring = flat(-105, 39.7, 0.0003);
  const building = { id: 'b', ring: flat(-105, 39.7, 0.0002) };
  const road = { id: 'r', path: [[-105.01, 39.7], [-104.99, 39.7]] as [number, number][] };
  const turbine = assetOverlapClash({ id: 'turb', kind: 'turbine', ring, buildings: [building], roads: [road], state, cfg });
  assert.ok(turbine.some((clash) => clash.type === 'turbine-building'));
  assert.ok(turbine.some((clash) => clash.type === 'turbine-road'));
  const solar = assetOverlapClash({ id: 'sol', kind: 'solar', ring, buildings: [building], roads: [], state, cfg });
  assert.equal(solar[0]?.type, 'solar-building');
  const clean = assetOverlapClash({
    id: 'turb',
    kind: 'turbine',
    ring,
    buildings: [{ id: 'far', ring: flat(-104, 39, 0.0002) }],
    roads: [{ id: 'far', path: [[-104.1, 39], [-104, 39]] }],
    state,
    cfg,
  });
  assert.equal(clean.length, 0);
  const overlap = structureOverlapClash({
    a: { id: 'a', ring, lat: 39.7, lon: -105 },
    b: { id: 'b', ring: flat(-105, 39.7, 0.00025) },
    state,
    cfg,
  });
  assert.equal(overlap?.type, 'structure-overlap');
  const apart = structureOverlapClash({
    a: { id: 'a', ring, lat: 39.7, lon: -105 },
    b: { id: 'b', ring: flat(-104, 39, 0.0002) },
    state,
    cfg,
  });
  assert.equal(apart, null);
});

test('pad intersection uses one shared local frame', () => {
  const origin: [number, number] = [-104.88, 40.09];
  const a = squareFootprint(origin[0], origin[1], 48);
  const beside = offsetMeters(origin[0], origin[1], 40, 0);
  const b = squareFootprint(beside[0], beside[1], 48);
  const self = intersectionAreaM2(a, a);
  const area = intersectionAreaM2(a, b);
  assert.ok(self > 2000 && self < 2400, String(self));
  assert.ok(area > 50 && area < self * 0.5, String(area));
  const farAt = offsetMeters(origin[0], origin[1], 200, 0);
  assert.equal(intersectionAreaM2(a, squareFootprint(farAt[0], farAt[1], 48)), 0);
  const inner = squareFootprint(origin[0], origin[1], 20);
  const contained = intersectionAreaM2(a, inner);
  const innerSelf = intersectionAreaM2(inner, inner);
  assert.ok(Math.abs(contained - innerSelf) < 1, `${contained} vs ${innerSelf}`);
});
