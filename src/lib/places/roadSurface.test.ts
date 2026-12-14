import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  CURB_DAY,
  LOT_DAY,
  PAVEMENT_DAY,
  PAVEMENT_NIGHT,
  WALK_DAY,
  decodeRoadPack,
} from './roadSurface.ts';

function looksLikeVoltage(color: [number, number, number, number]): boolean {
  const [r, g, b] = color;
  const yellow = r > 180 && g > 140 && b < 120;
  const orange = r > 180 && g > 70 && g < 170 && b < 100;
  return yellow || orange;
}

test('Longmont pavement is cool gray, not a voltage color', () => {
  for (const color of [PAVEMENT_DAY, PAVEMENT_NIGHT, CURB_DAY, WALK_DAY, LOT_DAY]) {
    assert.equal(looksLikeVoltage(color), false);
  }
});

test('the baked Longmont pavement pack decodes inside the widened bbox', () => {
  const file = readFileSync(new URL('../../../public/data/places/longmont-roads.bin', import.meta.url));
  const pack = decodeRoadPack(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength));
  assert.ok(pack.ground.length > 4000);
  assert.ok(pack.deck.length > 10);
  assert.ok(pack.walk.length > 1000);
  assert.ok(pack.lot.length > 100);
  assert.ok(pack.paint.length > 200);
  const lng = pack.ground[0][0];
  const lat = pack.ground[0][1];
  assert.ok(lng <= -105 && lng >= -105.2);
  assert.ok(lat >= 40.12 && lat <= 40.22);
  assert.ok(file.byteLength < 900_000);
});
