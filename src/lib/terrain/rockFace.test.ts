import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeRgbaPng, rockFaceRgba } from './rockFace.ts';

test('gentle ground stays transparent and a steep face becomes rock', () => {
  const width = 12;
  const height = 12;
  const flat = new Float32Array(width * height).fill(1600);
  const flatRgba = rockFaceRgba(flat, width, height, 2, 8, 8);
  assert.equal(flatRgba[3], 0);

  const steep = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) steep[y * width + x] = 1600 + x * 40;
  }
  const steepRgba = rockFaceRgba(steep, width, height, 2, 8, 8);
  const alpha = steepRgba[(4 * 8 + 4) * 4 + 3];
  assert.ok(alpha > 80, 'a steep face is visible rock');
  assert.ok(steepRgba[(4 * 8 + 4) * 4] < 160, 'rock stays a dark stone, not a gray plaster sheet');
});

test('the rock tile encodes as a png', () => {
  const rgba = new Uint8Array(4 * 4 * 4);
  rgba[3] = 200;
  const png = encodeRgbaPng(4, 4, rgba);
  assert.equal(png[0], 137);
  assert.equal(png[1], 80);
  assert.ok(png.length > 40);
});
