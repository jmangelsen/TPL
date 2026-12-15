/**
 * OpenMapTiles buildings start at zoom 13. A pitched view loads coarser tiles
 * toward the horizon, and those tiles have no building layer, so footprints
 * stop a few blocks from the camera. This fetches the zoom-13 children of
 * every coarser tile the view already loaded.
 */

import { VectorTile } from '@mapbox/vector-tile';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { PbfReader } from 'pbf';

export const BUILDING_TILE_ZOOM = 13;

export interface TileId {
  z: number;
  x: number;
  y: number;
}

export interface ViewBounds {
  west: number;
  south: number;
  east: number;
  north: number;
}

export interface Footprint {
  ring: [number, number][];
  props: Record<string, unknown>;
}

const cache = new Map<string, Footprint[]>();
const inflight = new Set<string>();
let generation = 0;
let notify: (() => void) | null = null;

export function buildingGeneration(): number {
  return generation;
}

export function cachedFootprints(): Footprint[] {
  const out: Footprint[] = [];
  for (const rows of cache.values()) out.push(...rows);
  return out;
}

export function tileKey(tile: TileId): string {
  return `${tile.z}/${tile.x}/${tile.y}`;
}

function tileLat(y: number, z: number): number {
  const n = Math.PI - (2 * Math.PI * y) / 2 ** z;
  return (180 / Math.PI) * Math.atan(Math.sinh(n));
}

export function tileBounds(tile: TileId): ViewBounds {
  const n = 2 ** tile.z;
  return {
    west: (tile.x / n) * 360 - 180,
    east: ((tile.x + 1) / n) * 360 - 180,
    north: tileLat(tile.y, tile.z),
    south: tileLat(tile.y + 1, tile.z),
  };
}

function overlaps(a: ViewBounds, b: ViewBounds): boolean {
  return a.west < b.east && a.east > b.west && a.south < b.north && a.north > b.south;
}

export function childrenAtZoom(tile: TileId, target: number): TileId[] {
  if (tile.z > target) return [];
  if (tile.z === target) return [tile];
  const n = 1 << (target - tile.z);
  const out: TileId[] = [];
  for (let dx = 0; dx < n; dx++) {
    for (let dy = 0; dy < n; dy++) {
      out.push({ z: target, x: tile.x * n + dx, y: tile.y * n + dy });
    }
  }
  return out;
}

/**
 * Zoom-13 tiles to fetch. Tiles the source already loaded at zoom 13 or
 * higher stay with querySourceFeatures. Coarser tiles expand to every
 * zoom-13 child that still intersects the view. Nothing is dropped for
 * being far from the camera.
 */
export function buildingTilesForView(loaded: readonly TileId[], view: ViewBounds): TileId[] {
  const seen = new Set<string>();
  const out: TileId[] = [];
  for (const tile of loaded) {
    if (tile.z >= BUILDING_TILE_ZOOM) continue;
    for (const child of childrenAtZoom(tile, BUILDING_TILE_ZOOM)) {
      const key = tileKey(child);
      if (seen.has(key)) continue;
      if (!overlaps(tileBounds(child), view)) continue;
      seen.add(key);
      out.push(child);
    }
  }
  return out;
}

function simplify(ring: [number, number][], max = 16): [number, number][] {
  if (ring.length <= max) return ring;
  const step = Math.ceil(ring.length / max);
  const out = ring.filter((_, index) => index % step === 0);
  const last = ring[ring.length - 1];
  const end = out[out.length - 1];
  if (!end || end[0] !== last[0] || end[1] !== last[1]) out.push(last);
  return out;
}

function ringsOf(geometry: { type?: string; coordinates?: unknown } | null | undefined): [number, number][][] {
  if (!geometry) return [];
  if (geometry.type === 'Polygon') {
    const ring = (geometry.coordinates as number[][][] | undefined)?.[0];
    return ring && ring.length >= 4 ? [ring.map((point) => [point[0], point[1]] as [number, number])] : [];
  }
  if (geometry.type === 'MultiPolygon') {
    return (geometry.coordinates as number[][][][] | undefined ?? [])
      .map((poly) => poly[0])
      .filter((ring) => ring && ring.length >= 4)
      .map((ring) => ring.map((point) => [point[0], point[1]] as [number, number]));
  }
  return [];
}

interface LoadedTile {
  state?: string;
  tileID?: { canonical?: TileId };
}

function readLoaded(map: MapLibreMap): TileId[] {
  const style = (map as unknown as {
    style?: { sourceCaches?: Record<string, { _tiles?: Record<string, LoadedTile> }> };
  }).style;
  const tiles = style?.sourceCaches?.openmaptiles?._tiles;
  const out: TileId[] = [];
  if (!tiles) return out;
  for (const tile of Object.values(tiles)) {
    const id = tile.tileID?.canonical;
    if (!id || (tile.state && tile.state !== 'loaded')) continue;
    out.push({ z: id.z, x: id.x, y: id.y });
  }
  return out;
}

function tileTemplate(map: MapLibreMap): string | null {
  const source = map.getSource('openmaptiles') as { tiles?: string[] } | undefined;
  const template = source?.tiles?.[0];
  return template && template.includes('{z}') ? template : null;
}

async function fetchTile(template: string, tile: TileId): Promise<Footprint[]> {
  const url = template
    .replace('{z}', String(tile.z))
    .replace('{x}', String(tile.x))
    .replace('{y}', String(tile.y));
  const response = await fetch(url);
  if (!response.ok) throw new Error(`building tile ${response.status}`);
  const decoded = new VectorTile(new PbfReader(new Uint8Array(await response.arrayBuffer())));
  const layer = decoded.layers.building;
  if (!layer) return [];
  const rows: Footprint[] = [];
  for (let i = 0; i < layer.length; i++) {
    const feature = layer.feature(i);
    const props = (feature.properties ?? {}) as Record<string, unknown>;
    const geometry = feature.toGeoJSON(tile.x, tile.y, tile.z).geometry as { type?: string; coordinates?: unknown };
    for (const ring of ringsOf(geometry)) {
      const simple = simplify(ring);
      if (simple.length >= 4) rows.push({ ring: simple, props });
    }
  }
  return rows;
}

export function buildingTilesPending(map: MapLibreMap): boolean {
  const template = tileTemplate(map);
  if (!template) return false;
  const bounds = map.getBounds();
  const view = { west: bounds.getWest(), south: bounds.getSouth(), east: bounds.getEast(), north: bounds.getNorth() };
  return buildingTilesForView(readLoaded(map), view).some((tile) => !cache.has(tileKey(tile)));
}

/** Fetch any zoom-13 building tiles the pitched view is missing. `onUpdate` runs after new tiles land. */
export function ensureBuildingTiles(map: MapLibreMap, onUpdate: () => void): void {
  notify = onUpdate;
  const template = tileTemplate(map);
  if (!template) return;
  const bounds = map.getBounds();
  const view = { west: bounds.getWest(), south: bounds.getSouth(), east: bounds.getEast(), north: bounds.getNorth() };
  const missing = buildingTilesForView(readLoaded(map), view).filter((tile) => {
    const key = tileKey(tile);
    return !cache.has(key) && !inflight.has(key);
  });
  if (!missing.length) return;
  for (const tile of missing) inflight.add(tileKey(tile));
  void pump(template, missing);
}

async function pump(template: string, missing: TileId[]): Promise<void> {
  const queue = missing.slice();
  let added = false;
  const workers = Array.from({ length: Math.min(4, queue.length) }, async () => {
    while (queue.length) {
      const tile = queue.shift();
      if (!tile) return;
      const key = tileKey(tile);
      try {
        cache.set(key, await fetchTile(template, tile));
        added = true;
      } catch {
        cache.delete(key);
      } finally {
        inflight.delete(key);
      }
    }
  });
  await Promise.all(workers);
  if (!added) return;
  generation += 1;
  const done = notify;
  notify = null;
  done?.();
}
