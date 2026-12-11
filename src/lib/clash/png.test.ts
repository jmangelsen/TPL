import assert from 'node:assert/strict';
import test from 'node:test';
import { decodePng, rgbPng } from './png';

test('rgb png round-trips', () => {
  const rgb = Uint8Array.from([10, 20, 30, 40, 50, 60, 70, 80, 90, 1, 2, 3]);
  const decoded = decodePng(rgbPng(2, 2, rgb));
  assert.equal(decoded.width, 2);
  assert.equal(decoded.height, 2);
  assert.equal(decoded.channels, 3);
  assert.deepEqual([...decoded.pixels], [...rgb]);
});
