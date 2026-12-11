/**
 * Terrarium DEM at the same zoom the map mesh uses, with a disk cache and a
 * small in-memory LRU. Samples are real meters, not the 1.5× drawn exaggeration.
 */

import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { TERRAIN_MAX_ZOOM, TERRAIN_TILES } from '../terrain/dem';
import { terrariumDecode } from '../seating';
import { decodePng } from './png';

const TILE = 256;

export function tileOf(lng: number, lat: number, z = TERRAIN_MAX_ZOOM): { z: number; x: number; y: number; px: number; py: number } {
  const n = 2 ** z;
  const xf = ((lng + 180) / 360) * n;
  const latRad = (lat * Math.PI) / 180;
  const yf = (1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2 * n;
  const x = Math.floor(xf);
  const y = Math.floor(yf);
  return { z, x, y, px: (xf - x) * TILE, py: (yf - y) * TILE };
}

export function tileKey(z: number, x: number, y: number): string {
  return `${z}/${x}/${y}`;
}

export class TerrariumDem {
  private mem = new Map<string, Float32Array | null>();
  private order: string[] = [];
  readonly failed = new Set<string>();
  fetched = 0;

  constructor(
    private cacheDir = '/tmp/tpl-dem-z15',
    private lru = 480,
    private zoom = TERRAIN_MAX_ZOOM,
  ) {}

  sample(lng: number, lat: number): number | null {
    const t = tileOf(lng, lat, this.zoom);
    const grid = this.mem.get(tileKey(t.z, t.x, t.y));
    if (!grid) return null;
    const z = bilinear(grid, t.px, t.py);
    // Void terrarium pixels decode near ±32768. Treat those as missing so a
    // conductor is not hung from a hole in the DEM.
    if (!Number.isFinite(z) || z < -500 || z > 9000) return null;
    return z;
  }

  async prefetchPoints(points: [number, number][], concurrency = 16): Promise<void> {
    const keys = new Set<string>();
    for (const [lng, lat] of points) {
      const t = tileOf(lng, lat, this.zoom);
      keys.add(tileKey(t.z, t.x, t.y));
    }
    await this.prefetchKeys([...keys], concurrency);
  }

  async prefetchKeys(keys: string[], concurrency = 16): Promise<void> {
    const missing = keys.filter((key) => !this.mem.has(key) && !this.failed.has(key));
    let cursor = 0;
    const workers = Array.from({ length: Math.min(concurrency, missing.length) }, async () => {
      while (cursor < missing.length) {
        const key = missing[cursor];
        cursor += 1;
        await this.load(key);
      }
    });
    await Promise.all(workers);
  }

  private async load(key: string): Promise<void> {
    const [z, x, y] = key.split('/').map(Number);
    const file = join(this.cacheDir, String(z), String(x), `${y}.png`);
    try {
      let bytes: Uint8Array;
      if (existsSync(file)) {
        bytes = readFileSync(file);
      } else {
        const url = TERRAIN_TILES.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y));
        const response = await fetch(url);
        if (!response.ok) {
          this.failed.add(key);
          this.remember(key, null);
          return;
        }
        bytes = new Uint8Array(await response.arrayBuffer());
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, bytes);
        this.fetched += 1;
      }
      const png = decodePng(bytes);
      if (png.channels < 3) throw new Error('terrarium tile is not rgb');
      const elev = new Float32Array(TILE * TILE);
      for (let i = 0; i < TILE * TILE; i++) {
        const p = i * png.channels;
        elev[i] = terrariumDecode(png.pixels[p], png.pixels[p + 1], png.pixels[p + 2]);
      }
      this.remember(key, elev);
    } catch (err) {
      this.failed.add(key);
      this.remember(key, null);
      console.warn('[dem]', key, err instanceof Error ? err.message : err);
    }
  }

  private remember(key: string, elev: Float32Array | null): void {
    const existing = this.order.indexOf(key);
    if (existing >= 0) this.order.splice(existing, 1);
    this.mem.set(key, elev);
    this.order.push(key);
    while (this.order.length > this.lru) {
      const drop = this.order.shift();
      if (drop) this.mem.delete(drop);
    }
  }
}

function bilinear(grid: Float32Array, px: number, py: number): number {
  const x0 = Math.max(0, Math.min(TILE - 1, Math.floor(px)));
  const y0 = Math.max(0, Math.min(TILE - 1, Math.floor(py)));
  const x1 = Math.min(TILE - 1, x0 + 1);
  const y1 = Math.min(TILE - 1, y0 + 1);
  const tx = Math.max(0, Math.min(1, px - x0));
  const ty = Math.max(0, Math.min(1, py - y0));
  const i00 = grid[y0 * TILE + x0];
  const i10 = grid[y0 * TILE + x1];
  const i01 = grid[y1 * TILE + x0];
  const i11 = grid[y1 * TILE + x1];
  return i00 * (1 - tx) * (1 - ty) + i10 * tx * (1 - ty) + i01 * (1 - tx) * ty + i11 * tx * ty;
}
