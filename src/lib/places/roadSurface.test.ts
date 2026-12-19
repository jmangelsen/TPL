import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { nightRoadRgb } from '../terrain/cityStyle.ts';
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
  for (const color of [PAVEMENT_DAY, CURB_DAY]) {
    assert.ok(color[2] + 8 >= color[0], 'day road gray stays cool');
  }
  assert.deepEqual(PAVEMENT_NIGHT.slice(0, 3), nightRoadRgb('primary'));
  assert.ok(PAVEMENT_NIGHT[0] > PAVEMENT_NIGHT[2], 'night pavement is the warm lit asphalt');
  assert.ok(PAVEMENT_NIGHT[0] > 46 && PAVEMENT_NIGHT[1] > 50, 'night pavement is not the crushed fill that never showed');
  const lum = (color: [number, number, number, number]) => 0.3 * color[0] + 0.59 * color[1] + 0.11 * color[2];
  const paleGround = 0.3 * 168 + 0.59 * 164 + 0.11 * 150;
  assert.ok(lum(PAVEMENT_DAY) < paleGround - 40, 'the fill separates from pale ground');
  assert.ok(lum(CURB_DAY) < lum(PAVEMENT_DAY) - 12, 'one casing, darker than the fill');
});

test('parking aisles can be recognized from the baked lots', () => {
  const source = readFileSync(new URL('./roadSurface.ts', import.meta.url), 'utf8');
  assert.match(source, /export function longmontLotContains/);
  const scene = readFileSync(new URL('../terrain/cityScene.ts', import.meta.url), 'utf8');
  assert.match(scene, /parking_aisle/);
  assert.match(scene, /longmontLotContains/);
  assert.match(scene, /pathFollowsStreet/);
  assert.match(scene, /service !== 'alley'/);
  assert.match(scene, /publishDrapedRoads/);
  assert.match(scene, /roadRibbonsDrawn\(\)/);
  const lots = readFileSync(new URL('./roadSurface.ts', import.meta.url), 'utf8');
  assert.match(lots, /getCenter/);
  assert.match(lots, /terrainRevision/);
});

test('Longmont lots stay, and the driving surface is not a second polygon', () => {
  const source = readFileSync(new URL('./roadSurface.ts', import.meta.url), 'utf8');
  assert.equal(source.includes("id: 'tpl-lm-curb'"), false);
  assert.equal(source.includes("id: 'tpl-lm-pavement'"), false);
  assert.equal(source.includes("'tpl-lm-lot'"), true);
  assert.match(source, /depthWriteEnabled: false/);
  assert.match(source, /unlit: true/);
  assert.match(source, /updateTriggers: \{ getFillColor: color \}/);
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
