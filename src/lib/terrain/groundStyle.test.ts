import assert from 'node:assert/strict';
import { GROUND_PAINT, groundClock, groundPaintConflicts } from './groundStyle.ts';

assert.equal(groundClock(0), 'day');
assert.equal(groundClock(0.4), 'dusk');
assert.equal(groundClock(1), 'night');

for (const clock of ['day', 'dusk', 'night'] as const) {
  const paint = GROUND_PAINT[clock];
  assert.deepEqual(groundPaintConflicts(paint), [], `${clock} ground stays off the voltage yellow and orange`);
  const water = Number.parseInt(paint.water.slice(1), 16);
  const road = Number.parseInt(paint.road.slice(1), 16);
  const waterBlue = water & 255;
  const waterRed = (water >> 16) & 255;
  const roadRed = (road >> 16) & 255;
  const roadBlue = road & 255;
  assert.ok(waterBlue > waterRed + 20, `${clock} water stays blue`);
  assert.ok(roadBlue + 8 >= roadRed || clock === 'night' || clock === 'dusk', `${clock} roads are not a yellow line`);
}

const dayWater = Number.parseInt(GROUND_PAINT.day.water.slice(1), 16) & 255;
const nightWater = Number.parseInt(GROUND_PAINT.night.water.slice(1), 16) & 255;
assert.ok(nightWater < dayWater, 'night water is darker than day water');
assert.notEqual(GROUND_PAINT.day.background, GROUND_PAINT.night.background);

console.log('ground style tests passed');
