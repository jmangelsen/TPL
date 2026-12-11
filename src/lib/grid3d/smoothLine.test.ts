import assert from 'node:assert/strict';
import { test } from 'node:test';
import { offsetMeters } from './geo';
import { crossTrackM, segmentT, smoothTransmissionLine } from './smoothLine';

test('a straight HIFLD segment over rough terrain at 5× relief stays on the chord', () => {
  const a: [number, number] = [-105.2, 39.6];
  const b: [number, number] = [-104.7, 39.85];
  const noisy: [number, number][] = [];
  for (let i = 0; i <= 24; i++) {
    const t = i / 24;
    const lng = a[0] + (b[0] - a[0]) * t;
    const lat = a[1] + (b[1] - a[1]) * t;
    noisy.push(i === 0 || i === 24 ? [lng, lat] : offsetMeters(lng, lat, Math.sin(i * 1.7) * 12, Math.cos(i) * 8));
  }
  const terrain = (lng: number, lat: number) => 1500 + Math.sin(lng * 480) * 90 + Math.cos(lat * 410) * 70;
  const path = smoothTransmissionLine(noisy, terrain, 5, 8);
  assert.ok(path && path.length >= 2);
  const z0 = terrain(a[0], a[1]) * 5 + 8;
  const z1 = terrain(b[0], b[1]) * 5 + 8;
  let drapeSwing = 0;
  for (const point of path) {
    const lateral = crossTrackM([point[0], point[1]], a, b);
    assert.ok(lateral < 1, `lateral wobble ${lateral.toFixed(2)} m`);
    const t = segmentT([point[0], point[1]], a, b);
    const chord = z0 + (z1 - z0) * t;
    const vertical = Math.abs(point[2] - chord);
    assert.ok(vertical < 0.25, `vertical wobble ${vertical.toFixed(2)} m`);
    drapeSwing = Math.max(drapeSwing, Math.abs(point[2] - (terrain(point[0], point[1]) * 5 + 8)));
  }
  assert.ok(drapeSwing > 50, `fixture should be rougher than the chord, swing was ${drapeSwing.toFixed(1)} m`);
});
