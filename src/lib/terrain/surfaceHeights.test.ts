import assert from 'node:assert/strict';
import { test } from 'node:test';
import { terrariumDecode, terrariumEncode } from '../seating.ts';
import { decodeTerrariumPng, repairDemSpikes } from './gradeDem.ts';
import { rgbPng } from '../clash/png.ts';
import {
  cleanLineElevations,
  drapeElevations,
  median,
  ringArea,
  shorelineElevation,
  solidPolygonRings,
  waterParts,
} from './surfaceHeights.ts';

test('a water body uses the shoreline median and ignores a spike', () => {
  const z = shorelineElevation([1510, 1512, null, 1900, 1509, Number.NaN, 1511]);
  assert.ok(z != null && Math.abs(z - 1510.5) < 1, `shoreline ${z}`);
  assert.equal(median([]), null);
});

test('one known sample is not copied down a long road', () => {
  const points = Array.from({ length: 8 }, (_, i) => ({ lng: -105.1 + i * 0.002, lat: 40.17 }));
  const samples: (number | null)[] = [1520, null, null, null, null, null, null, null];
  const draped = drapeElevations(points, samples, { maxHoldM: 40 });
  const held = draped.filter((z) => z != null).length;
  assert.ok(held < draped.length, 'the rest of the road stays unset');
  assert.equal(draped[0], 1520);
  assert.equal(draped[draped.length - 1], null);
});

test('a missing elevation does not chord across a filled ring', () => {
  const points = [
    { lng: -105.1, lat: 40.17, z: 1500 },
    { lng: -105.1, lat: 40.171, z: 1501 },
    { lng: -105.09, lat: 40.17, z: null },
    { lng: -105.08, lat: 40.17, z: 1502 },
    { lng: -105.08, lat: 40.171, z: 1503 },
    { lng: -105.079, lat: 40.171, z: 1504 },
  ];
  const filled = solidPolygonRings(points);
  assert.equal(filled.length, 1);
  assert.ok(filled[0].every((point) => point.lng > -105.085));
  const paths = solidPolygonRings(points, 2);
  assert.equal(paths.length, 2);
  assert.ok(paths[0].every((point) => point.lng < -105.095));
  assert.ok(paths[1].every((point) => point.lng > -105.085));
});

test('a flat tile that steps off the grade is bridged', () => {
  const points = Array.from({ length: 12 }, (_, i) => ({ lng: -105.1 + i * 0.0015, lat: 40.17 }));
  const samples = [1500, 1508, 1516, 1400, 1400, 1400, 1400, 1400, 1400, 1540, 1548, 1556];
  const draped = drapeElevations(points, samples, { plateauM: 80, stepM: 8, spikeM: 500 });
  assert.ok(draped[5] != null && (draped[5] as number) > 1480, `plateau vertex stayed low: ${draped[5]}`);
  assert.ok((draped[5] as number) < 1560);
});

test('a line vertex spike and a NaN become the neighbor slope', () => {
  const cleaned = cleanLineElevations([1600, Number.NaN, 4200, 1610]);
  assert.ok(cleaned[1] != null && Math.abs((cleaned[1] as number) - 1605) < 30);
  assert.ok(cleaned[2] != null && (cleaned[2] as number) < 2000, `spike survived: ${cleaned[2]}`);
  assert.ok((cleaned[0] as number) > 1500 && (cleaned[3] as number) > 1500);
});

test('holes and multipolygons keep their own rings', () => {
  const outer: [number, number][] = [[0, 0], [0, 4], [4, 4], [4, 0], [0, 0]];
  const hole: [number, number][] = [[1, 1], [2, 1], [1.2, 2], [1, 1]];
  const other: [number, number][] = [[10, 10], [10, 12], [12, 12], [12, 10], [10, 10]];
  const island: [number, number][] = [[1.3, 1.2], [1.5, 1.2], [1.5, 1.5], [1.3, 1.5], [1.3, 1.2]];
  const parts = waterParts([hole, other, outer, island]);
  assert.equal(parts.length, 3, 'outer, disjoint pond, and island');
  const withHole = parts.find((part) => part.length > 1);
  assert.ok(withHole, 'the outer keeps its hole');
  assert.ok(ringArea(withHole![0]) > 0, 'outer is counter-clockwise');
  assert.ok(ringArea(withHole![1]) < 0, 'hole is clockwise');
  assert.equal(withHole![0].length, 5);
  assert.ok(parts.some((part) => part.length === 1 && part[0][0][0] >= 10), 'the second polygon is kept');
  assert.ok(parts.some((part) => part.length === 1 && part[0][0][0] > 1 && part[0][0][0] < 2), 'an island is its own part');
});

test('a one-pixel terrarium needle is replaced and a slope is kept', () => {
  const size = 8;
  const rgba = new Uint8Array(size * size * 4);
  const base = terrariumEncode(1600);
  for (let i = 0; i < size * size; i++) {
    const o = i * 4;
    rgba[o] = base[0];
    rgba[o + 1] = base[1];
    rgba[o + 2] = base[2];
    rgba[o + 3] = 255;
  }
  const spike = terrariumEncode(3200);
  const at = (px: number, py: number) => (py * size + px) * 4;
  rgba.set(spike, at(3, 3));
  for (let px = 0; px < size; px++) {
    const rgb = terrariumEncode(1600 + px * 4);
    rgba.set(rgb, at(px, 6));
  }
  const changed = repairDemSpikes(rgba, size);
  assert.ok(changed >= 1, 'the needle is rewritten');
  const decode = (px: number, py: number) => {
    const o = at(px, py);
    return rgba[o] * 256 + rgba[o + 1] + rgba[o + 2] / 256 - 32768;
  };
  assert.ok(Math.abs(decode(3, 3) - 1600) < 2, `needle stayed ${decode(3, 3)}`);
  assert.ok(decode(7, 6) > decode(0, 6) + 20, 'a real slope across the tile stays');
});

test('one terrarium red level is 256 m, and a PNG round trip keeps the file bytes', async () => {
  const low = terrariumEncode(1510);
  const high = terrariumEncode(1510 + 256);
  assert.equal(high[0] - low[0], 1, 'red steps by 1 per 256 m');
  assert.equal(terrariumDecode(high[0], low[1], low[2]) - terrariumDecode(low[0], low[1], low[2]), 256);
  const rgb = new Uint8Array(2 * 2 * 3);
  rgb.set(low, 0);
  rgb.set([low[0], low[1], (low[2] + 1) & 255], 3);
  rgb.set(high, 6);
  rgb.set(low, 9);
  const decoded = await decodeTerrariumPng(rgbPng(2, 2, rgb));
  assert.ok(decoded);
  assert.equal(decoded.width, 2);
  const bytes = [0, 1, 2, 4, 5, 6, 8, 9, 10, 12, 13, 14].map((i) => decoded.rgba[i]);
  assert.deepEqual(bytes, [...rgb]);
  const elev = (i: number) => terrariumDecode(decoded.rgba[i], decoded.rgba[i + 1], decoded.rgba[i + 2]);
  assert.ok(Math.abs(elev(0) - 1510) < 0.02);
  assert.ok(Math.abs(elev(8) - (1510 + 256)) < 0.02, 'the high pixel is one red level, not a canvas-converted needle');
});
