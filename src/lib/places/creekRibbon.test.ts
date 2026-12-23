import assert from 'node:assert/strict';
import { test } from 'node:test';
import { creekHalfWidths, creekQuads, densifyLngLat } from './creekRibbon.ts';

test('a river bank is wider than its channel, and a ditch stays narrow', () => {
  const river = creekHalfWidths('river');
  const ditch = creekHalfWidths('ditch');
  assert.ok(river.bank > river.channel);
  assert.ok(ditch.bank < river.bank);
});

test('densify keeps the ends and fills a long chord', () => {
  const line = densifyLngLat([[-105.11, 40.154], [-105.108, 40.154]], 4);
  assert.ok(line.length > 8);
  assert.equal(line[0][0], -105.11);
  assert.equal(line[line.length - 1][0], -105.108);
});

test('a creek quad stays a closed ribbon and lifts a bank above the mesh', () => {
  const path: [number, number, number][] = [
    [-105.11, 40.154, 1510],
    [-105.1096, 40.154, 1510.2],
    [-105.1092, 40.1541, 1510.4],
  ];
  const quads = creekQuads(path, 8, () => 1512, 0.2);
  assert.equal(quads.length, 2);
  assert.equal(quads[0].length, 5);
  assert.ok(quads[0][0][2] >= 1512.2);
  const width = Math.hypot(
    (quads[0][0][0] - quads[0][3][0]) * 111320 * Math.cos(40.154 * Math.PI / 180),
    (quads[0][0][1] - quads[0][3][1]) * 110540,
  );
  assert.ok(width > 14 && width < 18, `bank width ${width}`);
});
