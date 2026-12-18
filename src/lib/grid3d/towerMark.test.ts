import assert from 'node:assert/strict';
import test from 'node:test';
import { MODEL_NATIVE_HEIGHT } from './gltf.ts';
import { markStaysLocal, towerMarks } from './towerMark.ts';

test('a lattice mark stays at the mapped height and the mapped footprint', () => {
  const height = 40;
  const marks = towerMarks({
    position: [-105.1, 40.16, 1500],
    model: 'lattice',
    scale: height / MODEL_NATIVE_HEIGHT.lattice,
    heading: 0,
    color: [206, 210, 214, 255],
  });
  assert.ok(marks.length >= 5);
  let maxZ = 0;
  let minZ = Infinity;
  for (const path of marks) {
    for (const point of path) {
      maxZ = Math.max(maxZ, point[2]);
      minZ = Math.min(minZ, point[2]);
    }
  }
  assert.ok(Math.abs(maxZ - 1540) < 0.05, `top ${maxZ}`);
  assert.ok(Math.abs(minZ - 1500) < 0.05, `foot ${minZ}`);
  assert.ok(maxZ - minZ <= height + 0.05);
  assert.ok(marks.every(markStaysLocal));
  assert.equal(markStaysLocal([[-105.1, 40.16, 1500], [0, 0, 1500]]), false);
});
