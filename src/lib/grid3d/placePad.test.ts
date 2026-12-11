import assert from 'node:assert/strict';
import { test } from 'node:test';
import { placeTurbinePad } from './placePad';

test('a steep turbine pad uses the high ground and a skirt to the low side', () => {
  const lng = -101.97;
  const lat = 31.09;
  const terrain = (x: number, y: number) => {
    const east = (x - lng) * 111320 * Math.cos((lat * Math.PI) / 180);
    const north = (y - lat) * 110540;
    return 500 + east * 2 + north * 0.2;
  };
  const pad = placeTurbinePad(lng, lat, terrain, [180, 180, 180, 255]);
  assert.ok(pad);
  assert.ok(pad.skirt);
  const centroid = terrain(lng, lat);
  assert.ok(pad.z > centroid + 5, String(pad.z));
  assert.ok(pad.skirtBottom != null && pad.skirtBottom < centroid, String(pad.skirtBottom));
});
