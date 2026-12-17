import assert from 'node:assert/strict';
import { aerialDrapePaint, groundPlateOpacity } from './groundCover.ts';

const day = groundPlateOpacity(0);
const night = groundPlateOpacity(1);
assert.equal(day, 0, 'the land-cover plate is not drawn by day');
assert.equal(night, 0, 'the land-cover plate is not drawn at night');
assert.equal(day, night, 'day and night share one ground, with no floating image quad');
const dayAir = aerialDrapePaint(0);
const duskAir = aerialDrapePaint(0.4);
const nightAir = aerialDrapePaint(1);
assert.equal(dayAir.brightnessMax, 1);
assert.ok(nightAir.brightnessMax < 0.2 && nightAir.opacity < 0.3, 'a night photo cannot leave a white road');
assert.ok(duskAir.brightnessMax < dayAir.brightnessMax && duskAir.brightnessMax > nightAir.brightnessMax);

console.log('ground cover tests passed');
