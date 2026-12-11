/**
 * Flattens terrarium pixels under graded pads so the terrain mesh matches the pad
 * instead of cutting through a roof. Tiles that miss every pad are returned unchanged.
 * The protocol runs only in the browser; the pixel edit itself is pure.
 */
import * as maplibregl from 'maplibre-gl';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { pointInRing, type LngLat } from '../seating';

/** Same ids as src/lib/terrain/dem.ts. Kept here so the two modules do not import each other. */
const TERRAIN_SOURCE_ID = 'tpl-terrarium';
const TERRAIN_TILES = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';

export type TerrainPad = {
  id: string;
  ring: LngLat[];
  /** Real meters, not the exaggerated mesh height. */
  elevationM: number;
};

const groups = new globalThis.Map<string, TerrainPad[]>();
let revision = 0;
let installed = false;
const patchStats = { patched: 0, unchanged: 0, failed: 0 };

export function terrainPatchStats(): { patched: number; unchanged: number; failed: number } {
  return { ...patchStats };
}

export function terrainPadRevision(): number {
  return revision;
}

export function setTerrainPadGroup(name: string, pads: TerrainPad[]): number {
  const prev = groups.get(name) ?? [];
  if (padsEqual(prev, pads)) return revision;
  if (!pads.length) groups.delete(name);
  else groups.set(name, pads.slice().sort((a, b) => a.id.localeCompare(b.id)));
  revision += 1;
  return revision;
}

export function allTerrainPads(): TerrainPad[] {
  const out: TerrainPad[] = [];
  for (const pads of groups.values()) out.push(...pads);
  return out;
}

/** `https://…/{z}/{x}/{y}.png` served through the graded-DEM protocol. */
export function gradedTerrainTiles(): string {
  return TERRAIN_TILES.replace(/^https:\/\//, 'tpldem://');
}

export function installGradedDemProtocol(): void {
  if (installed) return;
  installed = true;
  maplibregl.addProtocol('tpldem', async (params, abortController) => {
    const httpsUrl = params.url.replace(/^tpldem:\/\//, 'https://').split('?')[0];
    const response = await fetch(httpsUrl, { signal: abortController?.signal });
    if (!response.ok) throw new Error(`DEM tile ${response.status}`);
    const original = await response.arrayBuffer();
    const tile = parseTile(httpsUrl);
    const pads = tile ? padsOnTile(tile.z, tile.x, tile.y) : [];
    if (!tile || !pads.length) {
      patchStats.unchanged += 1;
      return { data: original };
    }
    try {
      const patched = await patchTerrariumPng(original, tile.z, tile.x, tile.y, pads);
      if (patched) patchStats.patched += 1;
      else patchStats.unchanged += 1;
      return { data: patched ?? original };
    } catch (err) {
      patchStats.failed += 1;
      console.warn('[terrain] pad patch failed', err);
      return { data: original };
    }
  });
}

let reloadTimer: number | null = null;
let reloadMap: MapLibreMap | null = null;

export function reloadGradedTerrain(map: MapLibreMap): void {
  reloadMap = map;
  if (reloadTimer != null) return;
  const fire = () => {
    reloadTimer = null;
    const live = reloadMap;
    if (!live) return;
    const source = live.getSource(TERRAIN_SOURCE_ID) as { setTiles?: (tiles: string[]) => void } | undefined;
    if (source?.setTiles) {
      source.setTiles([`${gradedTerrainTiles()}?r=${revision}`]);
      return;
    }
    const style = live.style as unknown as { sourceCaches?: Record<string, { clearTiles?: () => void }> };
    style?.sourceCaches?.[TERRAIN_SOURCE_ID]?.clearTiles?.();
    live.triggerRepaint();
  };
  if (typeof window === 'undefined') fire();
  else reloadTimer = window.setTimeout(fire, 450) as unknown as number;
}

export function tileLngLat(z: number, x: number, y: number, px: number, py: number, size = 256): LngLat {
  const n = 2 ** z;
  const lng = ((x + (px + 0.5) / size) / n) * 360 - 180;
  const merc = Math.PI - (2 * Math.PI * (y + (py + 0.5) / size)) / n;
  const lat = (180 / Math.PI) * Math.atan(Math.sinh(merc));
  return [lng, lat];
}

export function patchTerrariumRgba(
  rgba: Uint8Array | Uint8ClampedArray,
  size: number,
  z: number,
  x: number,
  y: number,
  pads: TerrainPad[],
): number {
  const hits = pads.filter((pad) => boundsHit(tileBounds(z, x, y), ringBounds(pad.ring)));
  if (!hits.length) return 0;
  let changed = 0;
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const [lng, lat] = tileLngLat(z, x, y, px, py, size);
      for (const pad of hits) {
        if (!pointInRing(lng, lat, pad.ring)) continue;
        const encoded = encodeInto(rgba, (py * size + px) * 4, pad.elevationM);
        if (encoded) changed += 1;
        break;
      }
    }
  }
  return changed;
}

function encodeInto(rgba: Uint8Array | Uint8ClampedArray, offset: number, meters: number): boolean {
  let scaled = Math.round((meters + 32768) * 256);
  scaled = Math.max(0, Math.min(scaled, 256 * 256 * 256 - 1));
  const b = scaled % 256;
  const rest = Math.floor(scaled / 256);
  const g = rest % 256;
  const r = Math.floor(rest / 256);
  if (rgba[offset] === r && rgba[offset + 1] === g && rgba[offset + 2] === b) return false;
  rgba[offset] = r;
  rgba[offset + 1] = g;
  rgba[offset + 2] = b;
  rgba[offset + 3] = 255;
  return true;
}

async function patchTerrariumPng(original: ArrayBuffer, z: number, x: number, y: number, pads: TerrainPad[]): Promise<ArrayBuffer | null> {
  if (typeof createImageBitmap !== 'function' || typeof OffscreenCanvas === 'undefined') return null;
  const bitmap = await createImageBitmap(new Blob([original], { type: 'image/png' }), {
    colorSpaceConversion: 'none',
    premultiplyAlpha: 'none',
  });
  const size = bitmap.width;
  const height = bitmap.height;
  const canvas = new OffscreenCanvas(size, height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(bitmap, 0, 0);
  const image = ctx.getImageData(0, 0, size, height);
  const changed = patchTerrariumRgba(image.data, size, z, x, y, pads);
  bitmap.close();
  if (!changed) return null;
  ctx.putImageData(image, 0, 0);
  return encodePng(image.data, size, height);
}

function parseTile(url: string): { z: number; x: number; y: number } | null {
  const match = url.match(/\/(\d+)\/(\d+)\/(\d+)\.png$/);
  if (!match) return null;
  return { z: Number(match[1]), x: Number(match[2]), y: Number(match[3]) };
}

function padsOnTile(z: number, x: number, y: number): TerrainPad[] {
  const bounds = tileBounds(z, x, y);
  return allTerrainPads().filter((pad) => boundsHit(bounds, ringBounds(pad.ring)));
}

function tileBounds(z: number, x: number, y: number): [number, number, number, number] {
  const n = 2 ** z;
  const west = (x / n) * 360 - 180;
  const east = ((x + 1) / n) * 360 - 180;
  const north = mercatorLat(y / n);
  const south = mercatorLat((y + 1) / n);
  return [west, south, east, north];
}

/** yNorm is the slippy-map Y in tile units (0 at the north edge). Same formula as tileLngLat. */
function mercatorLat(yNorm: number): number {
  const merc = Math.PI * (1 - 2 * yNorm);
  return (180 / Math.PI) * Math.atan(Math.sinh(merc));
}

function ringBounds(ring: LngLat[]): [number, number, number, number] {
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  for (const [lng, lat] of ring) {
    west = Math.min(west, lng);
    east = Math.max(east, lng);
    south = Math.min(south, lat);
    north = Math.max(north, lat);
  }
  return [west, south, east, north];
}

function boundsHit(a: [number, number, number, number], b: [number, number, number, number]): boolean {
  return a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];
}

function padsEqual(a: TerrainPad[], b: TerrainPad[]): boolean {
  if (a.length !== b.length) return false;
  const left = a.slice().sort((p, q) => p.id.localeCompare(q.id));
  const right = b.slice().sort((p, q) => p.id.localeCompare(q.id));
  for (let i = 0; i < left.length; i++) {
    if (left[i].id !== right[i].id) return false;
    if (Math.abs(left[i].elevationM - right[i].elevationM) > 1.5) return false;
    if (left[i].ring.length !== right[i].ring.length) return false;
  }
  return true;
}

function crc32(bytes: Uint8Array): number {
  let c = ~0;
  for (let i = 0; i < bytes.length; i++) {
    c ^= bytes[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

async function encodePng(rgba: Uint8ClampedArray, width: number, height: number): Promise<ArrayBuffer> {
  const stride = width * 4 + 1;
  const raw = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0;
    raw.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * stride + 1);
  }
  const zipped = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const chunks = [chunk('IHDR', ihdr), chunk('IDAT', zipped), chunk('IEND', new Uint8Array())];
  const size = sig.length + chunks.reduce((n, c) => n + c.length, 0);
  const out = new Uint8Array(size);
  out.set(sig, 0);
  let offset = sig.length;
  for (const part of chunks) {
    out.set(part, offset);
    offset += part.length;
  }
  return out.buffer;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out[4] = type.charCodeAt(0);
  out[5] = type.charCodeAt(1);
  out[6] = type.charCodeAt(2);
  out[7] = type.charCodeAt(3);
  out.set(data, 8);
  const crc = crc32(out.subarray(4, 8 + data.length));
  view.setUint32(8 + data.length, crc);
  return out;
}
