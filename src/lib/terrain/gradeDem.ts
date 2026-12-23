/**
 * Flattens terrarium pixels under graded pads so the terrain mesh matches the pad
 * instead of cutting through a roof. Tiles that miss every pad are returned unchanged.
 * The protocol runs only in the browser; the pixel edit itself is pure.
 */
import * as maplibregl from 'maplibre-gl';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { pointInRing, type LngLat } from '../seating';
import { terrainCenterSeated } from './drawnElevation';
import { CORRIDOR_BLEND_MAX_M, CORRIDOR_SHOULDER_M, STREET_MAX_GRADE } from './roadGrade';

/** Same ids as src/lib/terrain/dem.ts. Kept here so the two modules do not import each other. */
const TERRAIN_SOURCE_ID = 'tpl-terrarium';
const TERRAIN_TILES = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';

export type TerrainPad = {
  id: string;
  ring: LngLat[];
  /** Real meters, not the exaggerated mesh height. */
  elevationM: number;
};

/** Grade-smoothed road bed. Elevations are true meters, not the exaggerated mesh. */
export type TerrainCorridor = {
  id: string;
  samples: { lng: number; lat: number; z: number }[];
  /** Half-width of the asphalt (plus sidewalk when one is drawn). */
  halfWidthM: number;
};

const SPIKE_M = 22;
const NODATA_LO = -500;
const NODATA_HI = 9000;

const groups = new globalThis.Map<string, TerrainPad[]>();
const corridorGroups = new globalThis.Map<string, TerrainCorridor[]>();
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

export function setTerrainCorridorGroup(name: string, corridors: TerrainCorridor[]): number {
  const prev = corridorGroups.get(name) ?? [];
  if (corridorsEqual(prev, corridors)) return revision;
  if (!corridors.length) corridorGroups.delete(name);
  else corridorGroups.set(name, corridors.slice().sort((a, b) => a.id.localeCompare(b.id)));
  revision += 1;
  return revision;
}

function allCorridors(): TerrainCorridor[] {
  const out: TerrainCorridor[] = [];
  for (const list of corridorGroups.values()) out.push(...list);
  return out;
}

/** `https://…/{z}/{x}/{y}.png` served through the graded-DEM protocol. */
export function gradedTerrainTiles(): string {
  return TERRAIN_TILES.replace(/^https:\/\//, 'tpldem://');
}

const rawTileBytes = new Map<string, ArrayBuffer>();
const rawTileInflight = new Map<string, Promise<ArrayBuffer>>();
const patchedTiles = new Map<string, ArrayBuffer>();
let patchedRevision = -1;
let patchActive = 0;
let centerPatchActive = 0;
const patchWaiters: Array<{ priority: number; resolve: () => void }> = [];
let terrainView: { lng: number; lat: number; zoom: number } | null = null;

/** Remember the camera so a pitched fan of DEM tiles does not bury the center tile. */
export function noteTerrainView(map: MapLibreMap): void {
  try {
    const center = map.getCenter();
    terrainView = { lng: center.lng, lat: center.lat, zoom: map.getZoom() };
  } catch {
    /* map already removed */
  }
}

function lngLatToTile(lng: number, lat: number, z: number): { x: number; y: number } {
  const n = 2 ** z;
  const x = ((lng + 180) / 360) * n;
  const latRad = (lat * Math.PI) / 180;
  const y = ((1 - Math.asinh(Math.tan(latRad)) / Math.PI) / 2) * n;
  return { x, y };
}

/** Lower is sooner. The tile under the camera beats the far skirt at 68° pitch. */
export function demPatchPriority(z: number, x: number, y: number): number {
  if (!terrainView) return 50;
  const tile = lngLatToTile(terrainView.lng, terrainView.lat, z);
  const dist = Math.hypot(x + 0.5 - tile.x, y + 0.5 - tile.y);
  return dist + Math.abs(z - terrainView.zoom) * 0.35;
}

function wakePatchWaiter(): void {
  if (!patchWaiters.length) return;
  patchWaiters.sort((a, b) => a.priority - b.priority);
  patchWaiters.shift()?.resolve();
}

/** Keep a few elevation tiles decoding at once so the mesh can seat between them. */
async function withPatchSlot<T>(priority: number, work: () => Promise<T>): Promise<T> {
  const center = priority < 1.35;
  if (center) {
    if (centerPatchActive >= 1 && patchActive >= 4) {
      await new Promise<void>((resolve) => {
        patchWaiters.push({ priority, resolve });
      });
    }
  } else if (patchActive >= 3) {
    await new Promise<void>((resolve) => {
      patchWaiters.push({ priority, resolve });
    });
  }
  patchActive += 1;
  if (center) centerPatchActive += 1;
  try {
    return await work();
  } finally {
    patchActive -= 1;
    if (center) centerPatchActive -= 1;
    wakePatchWaiter();
  }
}

function patchedCacheKey(httpsUrl: string): string {
  if (patchedRevision !== revision) {
    patchedTiles.clear();
    patchedRevision = revision;
  }
  return httpsUrl;
}

/** One network read per terrarium tile. Mesh and relief share the bytes. */
async function loadTerrariumBytes(httpsUrl: string): Promise<ArrayBuffer> {
  const cached = rawTileBytes.get(httpsUrl);
  if (cached) return cached.slice(0);
  const inflight = rawTileInflight.get(httpsUrl);
  if (inflight) return (await inflight).slice(0);
  const pending = (async () => {
    let lastError: unknown = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const response = await fetch(httpsUrl);
        if (!response.ok) throw new Error(`DEM tile ${response.status}`);
        const bytes = await response.arrayBuffer();
        rawTileBytes.set(httpsUrl, bytes);
        return bytes;
      } catch (err) {
        lastError = err;
      }
    }
    const detail = lastError instanceof Error ? lastError.message : 'DEM tile failed';
    throw new Error(`terrarium ${detail}`);
  })();
  rawTileInflight.set(httpsUrl, pending);
  try {
    return (await pending).slice(0);
  } finally {
    rawTileInflight.delete(httpsUrl);
  }
}

export function installGradedDemProtocol(): void {
  if (installed) return;
  installed = true;
  // DEM tiles share MapLibre's image queue with every raster. The default cap
  // lets a slow elevation tile hold the slope-face requests behind it.
  try { maplibregl.setMaxParallelImageRequests(48); } catch { /* older runtime keeps the default */ }
  maplibregl.addProtocol('tpldem', async (params, abortController) => {
    const httpsUrl = params.url.replace(/^tpldem:\/\//, 'https://').split('?')[0];
    if (abortController?.signal.aborted) throw new Error('terrarium aborted');
    const cacheKey = patchedCacheKey(httpsUrl);
    const cachedPatch = patchedTiles.get(cacheKey);
    if (cachedPatch) return { data: cachedPatch.slice(0) };
    const original = await loadTerrariumBytes(httpsUrl);
    if (abortController?.signal.aborted) throw new Error('terrarium aborted');
    const again = patchedTiles.get(patchedCacheKey(httpsUrl));
    if (again) return { data: again.slice(0) };
    const tile = parseTile(httpsUrl);
    if (!tile) {
      patchStats.unchanged += 1;
      patchedTiles.set(httpsUrl, original);
      return { data: original.slice(0) };
    }
    const pads = padsOnTile(tile.z, tile.x, tile.y);
    const corridors = corridorsOnTile(tile.z, tile.x, tile.y);
    try {
      const patched = await withPatchSlot(demPatchPriority(tile.z, tile.x, tile.y), () => patchTerrariumPng(original, tile.z, tile.x, tile.y, pads, corridors));
      if (abortController?.signal.aborted) throw new Error('terrarium aborted');
      if (patched) patchStats.patched += 1;
      else patchStats.unchanged += 1;
      const data = patched ?? original;
      patchedTiles.set(patchedCacheKey(httpsUrl), data);
      return { data: data.slice(0) };
    } catch (err) {
      if (abortController?.signal.aborted) throw err;
      patchStats.failed += 1;
      console.warn('[terrain] pad patch failed', err);
      return { data: original.slice(0) };
    }
  });
}

let reloadTimer: number | null = null;
let reloadMap: MapLibreMap | null = null;

function terrainHasHeight(map: MapLibreMap): boolean {
  return terrainCenterSeated(map);
}

export function reloadGradedTerrain(map: MapLibreMap): void {
  reloadMap = map;
  if (reloadTimer != null) return;
  const fire = () => {
    reloadTimer = null;
    const live = reloadMap;
    if (!live) return;
    // Rebuilding the mesh before the first height arrives drops the tiles that
    // would have seated the ground. Pads and corridors apply after that seat.
    if (!terrainHasHeight(live)) {
      if (typeof window === 'undefined') return;
      reloadTimer = window.setTimeout(fire, 400) as unknown as number;
      return;
    }
    const tiles = [`${gradedTerrainTiles()}?r=${revision}`];
    let refreshed = false;
    // Pads and corridors change the mesh. The relief source is the hillshade
    // copy of the same tiles and does not need a second rebuild.
    const source = live.getSource(TERRAIN_SOURCE_ID) as { setTiles?: (tiles: string[]) => void } | undefined;
    if (source?.setTiles) {
      source.setTiles(tiles);
      refreshed = true;
    }
    if (refreshed) return;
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
  corridors: TerrainCorridor[] = [],
): number {
  let changed = corridors.length ? paintCorridors(rgba, size, z, x, y, corridors) : 0;
  const hits = pads.filter((pad) => boundsHit(tileBounds(z, x, y), ringBounds(pad.ring)));
  if (!hits.length) return changed;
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

async function patchTerrariumPng(
  original: ArrayBuffer,
  z: number,
  x: number,
  y: number,
  pads: TerrainPad[],
  corridors: TerrainCorridor[],
): Promise<ArrayBuffer | null> {
  // Terrarium stores elevation in the raw PNG bytes: one level of red is 256 m.
  // Drawing the tile to a canvas and reading it back (the old path) does not
  // return those bytes on iPhone. Safari color-converts into Display P3 and
  // also noised the read to stop fingerprinting, so a one-level red change
  // became a 256 m needle. Repair then rewrote the converted buffer, and the
  // mesh grew tents, worst on coarse far-field tiles where one pixel is large.
  // Decode the file bytes. A failed decode returns the original PNG so MapLibre
  // can read it with its own VideoFrame path, never a canvas.
  const image = await decodeTerrariumPng(original);
  if (!image || image.width !== image.height || image.width < 2) return null;
  const changed = repairDemSpikes(image.rgba, image.width) + patchTerrariumRgba(image.rgba, image.width, z, x, y, pads, corridors);
  if (!changed) return null;
  return encodePng(image.rgba, image.width, image.height);
}

/** File bytes of an 8-bit RGB or RGBA PNG, expanded to RGBA. Null if the bytes are not that PNG. */
export async function decodeTerrariumPng(
  bytes: ArrayBuffer | Uint8Array,
): Promise<{ width: number; height: number; rgba: Uint8ClampedArray } | null> {
  try {
    if (typeof DecompressionStream === 'undefined') return null;
    const src = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    if (src.length < 8 || src[0] !== 137 || src[1] !== 80 || src[2] !== 78 || src[3] !== 71) return null;
    let offset = 8;
    let width = 0;
    let height = 0;
    let bitDepth = 8;
    let colorType = 2;
    const idat: Uint8Array[] = [];
    while (offset + 8 <= src.length) {
      const length = readU32(src, offset);
      const type = String.fromCharCode(src[offset + 4], src[offset + 5], src[offset + 6], src[offset + 7]);
      const data = src.subarray(offset + 8, offset + 8 + length);
      if (type === 'IHDR') {
        width = readU32(data, 0);
        height = readU32(data, 4);
        bitDepth = data[8];
        colorType = data[9];
      } else if (type === 'IDAT') idat.push(data);
      else if (type === 'IEND') break;
      if (!Number.isFinite(length) || length < 0) return null;
      offset += 12 + length;
    }
    if (bitDepth !== 8 || width < 1 || height < 1 || width > 4096 || height > 4096) return null;
    const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : 0;
    if (!channels) return null;
    const packed = concatBytes(idat);
    const raw = new Uint8Array(
      await new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer(),
    );
    const stride = width * channels;
    const rgba = new Uint8ClampedArray(width * height * 4);
    let prev = new Uint8Array(stride);
    let srcAt = 0;
    for (let y = 0; y < height; y++) {
      if (srcAt >= raw.length) return null;
      const filter = raw[srcAt];
      srcAt += 1;
      if (srcAt + stride > raw.length) return null;
      const row = raw.subarray(srcAt, srcAt + stride);
      srcAt += stride;
      const out = new Uint8Array(stride);
      for (let i = 0; i < stride; i++) {
        const left = i >= channels ? out[i - channels] : 0;
        const up = prev[i];
        const ul = i >= channels ? prev[i - channels] : 0;
        const v = row[i];
        if (filter === 0) out[i] = v;
        else if (filter === 1) out[i] = (v + left) & 255;
        else if (filter === 2) out[i] = (v + up) & 255;
        else if (filter === 3) out[i] = (v + Math.floor((left + up) / 2)) & 255;
        else if (filter === 4) out[i] = (v + paeth(left, up, ul)) & 255;
        else return null;
      }
      const at = y * width * 4;
      if (channels === 4) rgba.set(out, at);
      else {
        for (let x = 0; x < width; x++) {
          rgba[at + x * 4] = out[x * 3];
          rgba[at + x * 4 + 1] = out[x * 3 + 1];
          rgba[at + x * 4 + 2] = out[x * 3 + 2];
          rgba[at + x * 4 + 3] = 255;
        }
      }
      prev = out;
    }
    return { width, height, rgba };
  } catch {
    return null;
  }
}

function readU32(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0;
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  const size = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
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

function corridorsOnTile(z: number, x: number, y: number): TerrainCorridor[] {
  const bounds = tileBounds(z, x, y);
  return allCorridors().filter((corridor) => boundsHit(bounds, corridorBounds(corridor)));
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

function corridorBounds(corridor: TerrainCorridor): [number, number, number, number] {
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  for (const sample of corridor.samples) {
    west = Math.min(west, sample.lng);
    east = Math.max(east, sample.lng);
    south = Math.min(south, sample.lat);
    north = Math.max(north, sample.lat);
  }
  const reach = corridor.halfWidthM + CORRIDOR_SHOULDER_M + CORRIDOR_BLEND_MAX_M + 24;
  const latPad = reach / 110540;
  const mid = ((south + north) / 2) * Math.PI / 180;
  const lngPad = reach / (111320 * Math.cos(mid) || 1);
  return [west - lngPad, south - latPad, east + lngPad, north + latPad];
}

function decodeAt(rgba: Uint8Array | Uint8ClampedArray, index: number): number {
  const offset = index * 4;
  return rgba[offset] * 256 + rgba[offset + 1] + rgba[offset + 2] / 256 - 32768;
}

function isNodata(z: number): boolean {
  return z < NODATA_LO || z > NODATA_HI;
}

const NEEDLE_M = 70;

/**
 * One-pixel terrarium needles, including foothill tiles that have no road corridor.
 * A cliff is kept: its neighbors do not agree with each other, so there is no
 * cluster to snap the pixel to. A needle's neighbors do agree.
 */
export function repairDemSpikes(rgba: Uint8Array | Uint8ClampedArray, size: number): number {
  const count = size * size;
  let elev = new Float64Array(count);
  for (let i = 0; i < count; i++) elev[i] = decodeAt(rgba, i);
  for (let pass = 0; pass < 2; pass++) {
    const next = elev.slice();
    for (let py = 0; py < size; py++) {
      for (let px = 0; px < size; px++) {
        const cluster = neighborCluster(elev, size, px, py);
        if (!cluster || cluster.agree < 3) continue;
        const here = elev[py * size + px];
        if (isNodata(here) || Math.abs(here - cluster.median) > NEEDLE_M) next[py * size + px] = cluster.median;
      }
    }
    elev = next;
  }
  let changed = 0;
  for (let i = 0; i < count; i++) {
    if (encodeInto(rgba, i * 4, elev[i])) changed += 1;
  }
  return changed;
}

function neighborCluster(
  elev: Float64Array,
  size: number,
  px: number,
  py: number,
): { median: number; agree: number } | null {
  const values: number[] = [];
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (dx === 0 && dy === 0) continue;
      const x = px + dx;
      const y = py + dy;
      if (x < 0 || y < 0 || x >= size || y >= size) continue;
      const z = elev[y * size + x];
      if (isNodata(z)) continue;
      values.push(z);
    }
  }
  if (values.length < 3) return null;
  values.sort((a, b) => a - b);
  const mid = Math.floor(values.length / 2);
  const median = values.length % 2 === 1 ? values[mid] : (values[mid - 1] + values[mid]) / 2;
  let agree = 0;
  for (const value of values) if (Math.abs(value - median) <= 40) agree += 1;
  return { median, agree };
}

function lngLatToPixel(z: number, x: number, y: number, lng: number, lat: number, size: number): [number, number] {
  const n = 2 ** z;
  const px = (((lng + 180) / 360) * n - x) * size - 0.5;
  const latRad = (lat * Math.PI) / 180;
  const merc = Math.asinh(Math.tan(latRad));
  const py = (((1 - merc / Math.PI) / 2) * n - y) * size - 0.5;
  return [px, py];
}

function segHit(
  lng: number,
  lat: number,
  aLng: number,
  aLat: number,
  bLng: number,
  bLat: number,
): { dist: number; t: number } {
  const lat0 = (lat * Math.PI) / 180;
  const mx = 111320 * Math.cos(lat0);
  const my = 110540;
  const ax = (aLng - lng) * mx;
  const ay = (aLat - lat) * my;
  const bx = (bLng - lng) * mx;
  const by = (bLat - lat) * my;
  const vx = bx - ax;
  const vy = by - ay;
  const len2 = vx * vx + vy * vy;
  let t = 0;
  if (len2 > 1e-6) t = Math.max(0, Math.min(1, -(ax * vx + ay * vy) / len2));
  return { dist: Math.hypot(ax + t * vx, ay + t * vy), t };
}

function neighborMedian(elev: Float64Array, size: number, px: number, py: number): { median: number; spread: number } | null {
  const values: number[] = [];
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (dx === 0 && dy === 0) continue;
      const x = px + dx;
      const y = py + dy;
      if (x < 0 || y < 0 || x >= size || y >= size) continue;
      const z = elev[y * size + x];
      if (isNodata(z)) continue;
      values.push(z);
    }
  }
  if (values.length < 5) return null;
  values.sort((a, b) => a - b);
  const median = values.length % 2 === 1
    ? values[(values.length - 1) / 2]
    : (values[values.length / 2 - 1] + values[values.length / 2]) / 2;
  return { median, spread: values[values.length - 1] - values[0] };
}

/**
 * Isolated spikes and nodata near a road are replaced, then the bed is set to
 * the grade-smoothed elevation and a short shoulder blends back to the DEM.
 * Pads painted afterwards still win inside their rings.
 */
function paintCorridors(
  rgba: Uint8Array | Uint8ClampedArray,
  size: number,
  z: number,
  x: number,
  y: number,
  corridors: TerrainCorridor[],
): number {
  const count = size * size;
  const elev = new Float64Array(count);
  for (let i = 0; i < count; i++) elev[i] = decodeAt(rgba, i);
  const bestDist = new Float64Array(count);
  bestDist.fill(Number.POSITIVE_INFINITY);
  const bestZ = new Float64Array(count);
  const bestHalf = new Float64Array(count);

  for (const corridor of corridors) {
    const samples = corridor.samples;
    if (samples.length < 2 || !(corridor.halfWidthM > 0)) continue;
    const reach = corridor.halfWidthM + CORRIDOR_SHOULDER_M + CORRIDOR_BLEND_MAX_M + 12;
    for (let s = 1; s < samples.length; s++) {
      const a = samples[s - 1];
      const b = samples[s];
      const [ax, ay] = lngLatToPixel(z, x, y, a.lng, a.lat, size);
      const [bx, by] = lngLatToPixel(z, x, y, b.lng, b.lat, size);
      const lat = ((a.lat + b.lat) / 2) * Math.PI / 180;
      const padPx = reach / (156543.03392 * Math.cos(lat) / 2 ** z) + 3;
      const x0 = Math.max(0, Math.floor(Math.min(ax, bx) - padPx));
      const x1 = Math.min(size - 1, Math.ceil(Math.max(ax, bx) + padPx));
      const y0 = Math.max(0, Math.floor(Math.min(ay, by) - padPx));
      const y1 = Math.min(size - 1, Math.ceil(Math.max(ay, by) + padPx));
      for (let py = y0; py <= y1; py++) {
        for (let px = x0; px <= x1; px++) {
          const [lng, latPx] = tileLngLat(z, x, y, px, py, size);
          const hit = segHit(lng, latPx, a.lng, a.lat, b.lng, b.lat);
          if (hit.dist > reach) continue;
          const i = py * size + px;
          if (hit.dist < bestDist[i]) {
            bestDist[i] = hit.dist;
            bestZ[i] = a.z + (b.z - a.z) * hit.t;
            bestHalf[i] = corridor.halfWidthM;
          }
        }
      }
    }
  }

  const repaired = elev.slice();
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const i = py * size + px;
      if (!Number.isFinite(bestDist[i])) continue;
      const outer = bestHalf[i] + CORRIDOR_SHOULDER_M + CORRIDOR_BLEND_MAX_M + 12;
      if (bestDist[i] > outer) continue;
      const neigh = neighborMedian(elev, size, px, py);
      if (!neigh) continue;
      const here = elev[i];
      if (isNodata(here) || (Math.abs(here - neigh.median) > SPIKE_M && neigh.spread < SPIKE_M)) {
        repaired[i] = neigh.median;
      }
    }
  }

  // Outward from the bed, so each pixel can rise or fall only as fast as the street
  // grade. A step in the DEM becomes a ramp instead of a wall at the curb.
  const order: number[] = [];
  for (let i = 0; i < count; i++) if (Number.isFinite(bestDist[i])) order.push(i);
  order.sort((a, b) => bestDist[a] - bestDist[b]);
  const solved = new Float64Array(count);
  const solvedFlag = new Uint8Array(count);
  let changed = 0;
  for (const i of order) {
    const bed = bestHalf[i] + CORRIDOR_SHOULDER_M;
    const px = i % size;
    const py = (i / size) | 0;
    let elevZ = bestZ[i];
    if (bestDist[i] > bed) {
      const [, latPx] = tileLngLat(z, x, y, px, py, size);
      const mpp = (156543.03392 * Math.cos((latPx * Math.PI) / 180) / 2 ** z) * (256 / size);
      let lo = Number.NEGATIVE_INFINITY;
      let hi = Number.POSITIVE_INFINITY;
      let bounded = false;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = px + dx;
          const ny = py + dy;
          if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
          const j = ny * size + nx;
          if (!solvedFlag[j] || !(bestDist[j] < bestDist[i])) continue;
          const limit = STREET_MAX_GRADE * Math.max(0.5, mpp * Math.hypot(dx, dy));
          lo = Math.max(lo, solved[j] - limit);
          hi = Math.min(hi, solved[j] + limit);
          bounded = true;
        }
      }
      const dem = repaired[i];
      if (!bounded) {
        const limit = STREET_MAX_GRADE * bestDist[i];
        elevZ = Math.min(bestZ[i] + limit, Math.max(bestZ[i] - limit, dem));
      } else if (lo <= hi) {
        elevZ = Math.min(hi, Math.max(lo, dem));
      } else {
        elevZ = (lo + hi) / 2;
      }
    }
    solved[i] = elevZ;
    solvedFlag[i] = 1;
    if (encodeInto(rgba, i * 4, elevZ)) changed += 1;
  }
  return changed;
}

function corridorsEqual(a: TerrainCorridor[], b: TerrainCorridor[]): boolean {
  if (a.length !== b.length) return false;
  const left = a.slice().sort((p, q) => p.id.localeCompare(q.id));
  const right = b.slice().sort((p, q) => p.id.localeCompare(q.id));
  for (let i = 0; i < left.length; i++) {
    if (left[i].id !== right[i].id) return false;
    if (Math.abs(left[i].halfWidthM - right[i].halfWidthM) > 0.25) return false;
    if (left[i].samples.length !== right[i].samples.length) return false;
    for (let s = 0; s < left[i].samples.length; s++) {
      if (Math.abs(left[i].samples[s].z - right[i].samples[s].z) > 2.5) return false;
    }
  }
  return true;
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
