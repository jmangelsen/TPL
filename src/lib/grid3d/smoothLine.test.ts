import assert from 'node:assert/strict';
import { test } from 'node:test';
import { offsetMeters } from './geo';
import { haversineM } from './geo';
import { bumpTerrainRevision, elevationFromRenderedTile } from '../terrain/drawnElevation';
import { crossTrackM, drapeLoadedRuns, prepareLineEnds, segmentT, smoothTransmissionLine, spreadSharedEnds } from './smoothLine';

test('a straight HIFLD segment drapes on rough terrain instead of cutting a chord', () => {
  const a: [number, number] = [-105.2, 39.6];
  const b: [number, number] = [-104.7, 39.85];
  const noisy: [number, number][] = [];
  for (let i = 0; i <= 24; i++) {
    const t = i / 24;
    const lng = a[0] + (b[0] - a[0]) * t;
    const lat = a[1] + (b[1] - a[1]) * t;
    noisy.push(i === 0 || i === 24 ? [lng, lat] : offsetMeters(lng, lat, Math.sin(i * 1.7) * 12, Math.cos(i) * 8));
  }
  const terrain = (lng: number, lat: number) => 1500 + Math.sin(lng * 40) * 180 + Math.cos(lat * 30) * 90;
  const path = smoothTransmissionLine(noisy, terrain, 1, 8);
  assert.ok(path && path.length >= 2);
  const z0 = terrain(a[0], a[1]) + 8;
  const z1 = terrain(b[0], b[1]) + 8;
  let offChord = 0;
  for (const point of path) {
    const lateral = crossTrackM([point[0], point[1]], a, b);
    assert.ok(lateral < 1, `lateral wobble ${lateral.toFixed(2)} m`);
    const ground = terrain(point[0], point[1]) + 8;
    assert.ok(Math.abs(point[2] - ground) < 0.5, `point leaves the terrain by ${Math.abs(point[2] - ground).toFixed(2)} m`);
    const t = segmentT([point[0], point[1]], a, b);
    offChord = Math.max(offChord, Math.abs(point[2] - (z0 + (z1 - z0) * t)));
  }
  assert.ok(offChord > 40, `the slope should leave the endpoint chord, swing was ${offChord.toFixed(1)} m`);
});

test('a second drape of the same line does not sample the terrain again', () => {
  const line: [number, number][] = [[-105.2, 40.1], [-105.15, 40.12]];
  let calls = 0;
  const terrain = () => {
    calls += 1;
    return 1600;
  };
  const first = smoothTransmissionLine(line, terrain, 1, 8);
  const sampled = calls;
  const second = smoothTransmissionLine(line, terrain, 1, 8);
  assert.ok(first && second);
  assert.equal(calls, sampled);
  assert.equal(second.length, first.length);
  assert.equal(second[0][2], first[0][2]);
});

test('a nodata hole does not pull the line underground', () => {
  const line: [number, number][] = [[-105.2, 40.1], [-105.15, 40.12]];
  const terrain = (lng: number) => (lng < -105.18 ? -32768 : 1620);
  const path = smoothTransmissionLine(line, terrain, 1, 8);
  assert.ok(path && path.length >= 2);
  assert.ok(path.every((point) => point[2] > 1600), 'nodata stays off the path');
});

test('line height matches the rendered tile, and an unloaded sample is not a spike', () => {
  assert.equal(elevationFromRenderedTile(undefined), null);
  assert.equal(elevationFromRenderedTile(Number.NaN), null);
  const line: [number, number][] = [[-105.12, 40.15], [-105.08, 40.15]];
  let mesh = 1488;
  const terrain = () => elevationFromRenderedTile(mesh);
  const first = smoothTransmissionLine(line, terrain, 1, 8);
  assert.ok(first);
  for (const point of first) assert.ok(Math.abs(point[2] - 1496) < 1, `first seat ${point[2]}`);
  mesh = 1517;
  bumpTerrainRevision();
  const second = smoothTransmissionLine(line, terrain, 1, 8);
  assert.ok(second);
  for (const point of second) assert.ok(Math.abs(point[2] - 1525) < 1, `finer tile ${point[2]}`);
  const holed = (lng: number) => elevationFromRenderedTile(lng > -105.15 && lng < -105.1 ? undefined : 1516);
  const runs = drapeLoadedRuns([[-105.2, 40.1], [-105.05, 40.1]], holed, 1, 8);
  assert.ok(runs.length >= 2, 'the unloaded stretch splits the line');
  for (const run of runs) {
    for (const point of run) assert.ok(Math.abs(point[2] - 1524) < 2, `spike ${point[2]}`);
  }
});

const HUB: [number, number] = [-77.15853, 37.43738];

test('three circuits that share one HIFLD vertex stop short of the yard', () => {
  const arms: [number, number][][] = [
    [HUB, [-77.12, 37.42]],
    [HUB, [-77.19, 37.45]],
    [HUB, [-77.14, 37.46]],
  ];
  const spread = spreadSharedEnds(arms);
  for (const line of spread) {
    const away = haversineM(line[0], HUB);
    assert.ok(away > 90 && away < 140, `pullback ${away.toFixed(1)} m`);
  }
});

test('a two-line junction is not treated as a substation yard', () => {
  const arms: [number, number][][] = [
    [HUB, [-77.12, 37.42]],
    [HUB, [-77.19, 37.45]],
  ];
  const spread = spreadSharedEnds(arms);
  assert.equal(haversineM(spread[0][0], HUB), 0);
});

test('a detached end joins the one same-voltage neighbor', () => {
  const near: [number, number] = [-77.1578, 37.4379];
  const prepared = prepareLineEnds([
    { coords: [HUB, [-77.05, 37.40]], voltageKv: 230 },
    { coords: [near, [-77.10, 37.41]], voltageKv: 230 },
  ]);
  assert.equal(prepared.length, 2);
  const gap = haversineM(prepared[0].coords[0], prepared[1].coords[0]);
  assert.ok(gap < 1, `the gap closes, remaining ${gap.toFixed(1)} m`);
});

test('duplicate chords and short dashes are dropped', () => {
  const far: [number, number] = [-77.05, 37.40];
  const prepared = prepareLineEnds([
    { coords: [HUB, far], voltageKv: 230 },
    { coords: [HUB, far], voltageKv: 230 },
    { coords: [[-77.1582, 37.4375], [-77.1581, 37.4376]], voltageKv: 115 },
  ]);
  assert.equal(prepared.length, 1);
  assert.equal(prepared[0].voltageKv, 230);
});
