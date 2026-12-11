import assert from 'node:assert/strict';
import test from 'node:test';
import { patchTerrariumRgba, tileLngLat } from './terrain/gradeDem';
import {
  bufferRing,
  gradePad,
  measurePad,
  PAD_CLEARANCE_M,
  seatOnTerrain,
  SKIRT_MARGIN_M,
  terrariumDecode,
  terrariumEncode,
} from './seating';

test('seatOnTerrain keeps a miss empty and adds the offset', () => {
  assert.equal(seatOnTerrain(1, 2, () => null), null);
  assert.equal(seatOnTerrain(1, 2, () => 40, 3), 43);
});

test('a graded pad clears the high ground and the skirt reaches the low ground', () => {
  const ring: [number, number][] = [[0, 0], [0.002, 0], [0.002, 0.002], [0, 0.002], [0, 0]];
  const terrain = (lng: number, lat: number) => 100 + lng * 1000 + lat * 500;
  const pad = gradePad(ring, terrain, 8);
  assert.ok(pad);
  if (!pad) return;
  assert.ok(pad.floorZ >= pad.maxZ + PAD_CLEARANCE_M - 1e-6);
  assert.ok(pad.skirtBottom <= pad.minZ - SKIRT_MARGIN_M + 1e-6);
  assert.ok(pad.gradeZ >= pad.minZ && pad.gradeZ <= pad.maxZ);
  const roof = pad.floorZ + 13.5;
  const fit = measurePad(ring, terrain, pad.floorZ, roof, pad.skirtBottom, 7);
  assert.ok(fit);
  if (!fit) return;
  assert.ok(fit.terrainAboveRoofM <= 0, `roof penetration ${fit.terrainAboveRoofM}`);
  assert.ok(fit.gapM < 0.5, `gap ${fit.gapM}`);
});

test('terrarium bytes round-trip and a pad flattens only its own pixels', () => {
  const [r, g, b] = terrariumEncode(788.4);
  assert.ok(Math.abs(terrariumDecode(r, g, b) - 788.4) < 0.01);
  const size = 32;
  const rgba = new Uint8Array(size * size * 4);
  for (let i = 0; i < rgba.length; i += 4) {
    const enc = terrariumEncode(100);
    rgba[i] = enc[0];
    rgba[i + 1] = enc[1];
    rgba[i + 2] = enc[2];
    rgba[i + 3] = 255;
  }
  const [lng, lat] = tileLngLat(4, 3, 6, 16, 16, size);
  const ring = bufferRing(
    [
      [lng - 0.02, lat - 0.02],
      [lng + 0.02, lat - 0.02],
      [lng + 0.02, lat + 0.02],
      [lng - 0.02, lat + 0.02],
      [lng - 0.02, lat - 0.02],
    ],
    0,
  );
  const changed = patchTerrariumRgba(rgba, size, 4, 3, 6, [{ id: 'pad', ring, elevationM: 250 }]);
  assert.ok(changed > 0);
  const center = (16 * size + 16) * 4;
  assert.ok(Math.abs(terrariumDecode(rgba[center], rgba[center + 1], rgba[center + 2]) - 250) < 0.01);
  const corner = terrariumDecode(rgba[0], rgba[1], rgba[2]);
  assert.ok(Math.abs(corner - 100) < 0.01);
});
