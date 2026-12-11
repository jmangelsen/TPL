import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { terrariumEncode } from '../seating';
import { TerrariumDem, tileOf } from './dem';
import { rgbPng } from './png';

async function tileAt(dir: string, lng: number, lat: number, meters: number | null): Promise<TerrariumDem> {
  const tile = tileOf(lng, lat, 15);
  const rgb = new Uint8Array(256 * 256 * 3);
  if (meters != null) {
    const [r, g, b] = terrariumEncode(meters);
    for (let i = 0; i < 256 * 256; i++) {
      rgb[i * 3] = r;
      rgb[i * 3 + 1] = g;
      rgb[i * 3 + 2] = b;
    }
  }
  const folder = path.join(dir, '15', String(tile.x));
  mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(folder, `${tile.y}.png`), rgbPng(256, 256, rgb));
  const dem = new TerrariumDem(dir, 4, 15);
  await dem.prefetchPoints([[lng, lat]], 1);
  return dem;
}

test('a void terrarium tile is missing rather than a 32 km hole', async () => {
  const lng = -105;
  const lat = 39.7;
  const empty = await tileAt(mkdtempSync(path.join(tmpdir(), 'tpl-dem-')), lng, lat, null);
  assert.equal(empty.sample(lng, lat), null);
  const ground = await tileAt(mkdtempSync(path.join(tmpdir(), 'tpl-dem-')), lng, lat, 120);
  const z = ground.sample(lng, lat);
  assert.ok(z != null && Math.abs(z - 120) < 1, String(z));
});
