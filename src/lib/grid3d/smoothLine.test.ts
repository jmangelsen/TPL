import assert from 'node:assert/strict';
import { test } from 'node:test';
import { offsetMeters } from './geo';
import { crossTrackM, segmentT, smoothTransmissionLine } from './smoothLine';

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

test('a nodata hole does not pull the line underground', () => {
  const line: [number, number][] = [[-105.2, 40.1], [-105.15, 40.12]];
  const terrain = (lng: number) => (lng < -105.18 ? -32768 : 1620);
  const path = smoothTransmissionLine(line, terrain, 1, 8);
  assert.ok(path && path.length >= 2);
  assert.ok(path.every((point) => point[2] > 1600), 'nodata stays off the path');
});
