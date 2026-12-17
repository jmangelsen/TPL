import assert from 'node:assert/strict';
import test from 'node:test';
import { patchTerrariumRgba, tileLngLat } from './terrain/gradeDem';
import { terrainQueryZoom } from './terrain/dem';
import {
  bufferRing,
  gradePad,
  measurePad,
  PAD_CLEARANCE_M,
  seatFootprint,
  seatOnTerrain,
  SKIRT_MARGIN_M,
  squareFootprint,
  terrariumDecode,
  terrariumEncode,
  towerFootElevation,
} from './seating';

const pad: [number, number][] = [
  [-105.1, 39.7],
  [-105.0, 39.7],
  [-105.0, 39.8],
  [-105.1, 39.8],
  [-105.1, 39.7],
];

test('a lattice foot uses the low shore sample beside a lake', () => {
  assert.equal(towerFootElevation(1, 2, () => null), null);
  const shore = (lng: number) => (lng > 1 ? 1512 : 1604);
  const z = towerFootElevation(1, 40.1, shore, 8);
  assert.equal(z, 1512);
  assert.equal(towerFootElevation(1, 40.1, () => 1604, 8), 1604);
  assert.equal(towerFootElevation(1, 40.1, (lng) => (lng > 1 ? null : 1604), 8), null, 'a foot still loading holds the tower');
});

test('seatOnTerrain keeps a miss empty and adds the offset', () => {
  assert.equal(seatOnTerrain(1, 2, () => null), null);
  assert.equal(seatOnTerrain(1, 2, () => 40, 3), 43);
});

test('a graded pad clears the high ground and the skirt reaches the low ground', () => {
  const ring: [number, number][] = [[0, 0], [0.002, 0], [0.002, 0.002], [0, 0.002], [0, 0]];
  const terrain = (lng: number, lat: number) => 100 + lng * 1000 + lat * 500;
  const graded = gradePad(ring, terrain, 8);
  assert.ok(graded);
  if (!graded) return;
  assert.ok(graded.floorZ >= graded.maxZ + PAD_CLEARANCE_M - 1e-6);
  assert.ok(graded.skirtBottom <= graded.minZ - SKIRT_MARGIN_M + 1e-6);
  assert.ok(graded.gradeZ >= graded.minZ && graded.gradeZ <= graded.maxZ);
  const roof = graded.floorZ + 13.5;
  const fit = measurePad(ring, terrain, graded.floorZ, roof, graded.skirtBottom, 7);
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

test('the pad clears the highest sample and the skirt reaches below the lowest', () => {
  const seat = seatFootprint(pad, (lng, lat) => 2000 + (lng + 105.1) * 1000 + (lat - 39.7) * 500);
  assert.ok(seat);
  assert.ok(seat.skirtDepth > 0);
  assert.ok(seat.padElev > seat.padElev - seat.skirtDepth);
  const low = seat.padElev - seat.skirtDepth;
  assert.ok(seat.padElev >= 2000 + PAD_CLEARANCE_M);
  assert.ok(low <= 2000 - SKIRT_MARGIN_M + 1e-6);
  assert.ok(Math.abs(seat.padElev - (low + seat.skirtDepth)) < 1e-9);
});

test('a flat pad skirt is only the clearance margin', () => {
  const seat = seatFootprint(pad, () => 1610);
  assert.ok(seat);
  assert.equal(seat.padElev, 1610 + PAD_CLEARANCE_M);
  assert.ok(Math.abs(seat.skirtDepth - (PAD_CLEARANCE_M + SKIRT_MARGIN_M)) < 1e-6);
});

test('a missing DEM sample is skipped, and no samples returns null', () => {
  const seat = seatFootprint(pad, (lng) => (lng < -105.05 ? null : 1800));
  assert.ok(seat);
  assert.equal(seat.padElev, 1800 + PAD_CLEARANCE_M);
  assert.ok(Math.abs(seat.skirtDepth - (PAD_CLEARANCE_M + SKIRT_MARGIN_M)) < 1e-6);
  assert.equal(seatFootprint(pad, () => null), null);
  assert.equal(seatFootprint([[-105, 39], [-105, 39]], () => 1), null);
});

test('a square footprint is closed and surrounds the point', () => {
  const ring = squareFootprint(-104.9, 39.75, 20);
  assert.equal(ring.length, 5);
  assert.deepEqual(ring[0], ring[4]);
  const seat = seatFootprint(ring, () => 1500);
  assert.equal(seat?.padElev, 1500 + PAD_CLEARANCE_M);
  assert.ok(seat != null && Math.abs(seat.skirtDepth - (PAD_CLEARANCE_M + SKIRT_MARGIN_M)) < 1e-6);
});

test('terrain queries stay on the z15 terrarium mesh', () => {
  assert.equal(terrainQueryZoom(17), 15);
  assert.equal(terrainQueryZoom(12.4), 12.4);
  assert.equal(terrainQueryZoom(Number.NaN), 15);
});
