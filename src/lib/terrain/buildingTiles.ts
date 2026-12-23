/**
 * OpenMapTiles keeps building footprints through zoom 14. A view whose
 * loaded tiles are coarser than that has no building layer, so one patch
 * draws and the next block is empty. This fetches every zoom-14 tile in
 * the view that is not already loaded at zoom 14 or above.
 */

import { VectorTile } from '@mapbox/vector-tile';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { PbfReader } from 'pbf';
import { visibleMassRadiusM } from './cityStyle';

/**
 * OpenMapTiles draws the building layer at zoom 13 and 14, and 14 is the
 * last zoom that still carries it. A view covered by coarser tiles has no
 * footprints until these zoom-14 tiles are fetched.
 */
export const BUILDING_TILE_ZOOM = 14;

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
  id?: string;
  zoom?: number;
}

const cache = new Map<string, Footprint[]>();
const inflight = new Set<string>();
let generation = 0;
let notify: (() => void) | null = null;

export function buildingGeneration(): number {
  return generation;
}

/** The zoom-14 tile that contains this point. */
export function buildingTileKeyAt(lng: number, lat: number): string {
  const n = 2 ** BUILDING_TILE_ZOOM;
  const x = Math.floor(((lng + 180) / 360) * n);
  const clipped = Math.max(-85.05112878, Math.min(85.05112878, lat));
  const r = (clipped * Math.PI) / 180;
  const y = Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n);
  return tileKey({ z: BUILDING_TILE_ZOOM, x, y });
}

/** True once the zoom-14 tile for this point has been fetched, even if it held no buildings. */
export function hasBuildingTile(lng: number, lat: number): boolean {
  return cache.has(buildingTileKeyAt(lng, lat));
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

function lngToX(lng: number, z: number): number {
  return ((lng + 180) / 360) * 2 ** z;
}

function latToY(lat: number, z: number): number {
  const clipped = Math.max(-85.05112878, Math.min(85.05112878, lat));
  const r = (clipped * Math.PI) / 180;
  return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z;
}

function onBoundary(value: number): number {
  const nearest = Math.round(value);
  return Math.abs(value - nearest) < 1e-6 ? nearest : value;
}

/** Every tile of `zoom` whose interior meets the view. An edge that lands on a boundary is not a second tile. */
export function tilesInBounds(view: ViewBounds, zoom: number): TileId[] {
  const n = 2 ** zoom;
  const xWest = onBoundary(lngToX(view.west, zoom));
  const xEast = onBoundary(lngToX(view.east, zoom));
  const yNorth = onBoundary(latToY(view.north, zoom));
  const ySouth = onBoundary(latToY(view.south, zoom));
  const x0 = Math.max(0, Math.floor(Math.min(xWest, xEast) + 1e-9));
  const x1 = Math.min(n - 1, Math.floor(Math.max(xWest, xEast) - 1e-9));
  const y0 = Math.max(0, Math.floor(Math.min(yNorth, ySouth) + 1e-9));
  const y1 = Math.min(n - 1, Math.floor(Math.max(yNorth, ySouth) - 1e-9));
  const out: TileId[] = [];
  if (x1 < x0 || y1 < y0) return out;
  for (let x = x0; x <= x1; x++) {
    for (let y = y0; y <= y1; y++) out.push({ z: zoom, x, y });
  }
  return out;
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
 * Zoom-14 building tiles the view still needs. A loaded tile at zoom 14 or
 * above already has the footprints, so it is not fetched again. A coarser
 * tile does not: the building layer is absent there, and skipping it leaves
 * a hard edge with one filled patch and empty blocks beside it.
 */
export function buildingTilesForView(loaded: readonly TileId[], view: ViewBounds): TileId[] {
  const covered = new Set<string>();
  for (const tile of loaded) {
    if (tile.z < BUILDING_TILE_ZOOM) continue;
    const shift = tile.z - BUILDING_TILE_ZOOM;
    covered.add(tileKey({
      z: BUILDING_TILE_ZOOM,
      x: tile.x >> shift,
      y: tile.y >> shift,
    }));
  }
  return tilesInBounds(view, BUILDING_TILE_ZOOM).filter((tile) => !covered.has(tileKey(tile)));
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

interface SourceCache {
  _tiles?: Record<string, LoadedTile>;
  getRenderableIds?: () => string[];
}

function readLoaded(map: MapLibreMap): TileId[] {
  const cache = (map as unknown as {
    style?: { sourceCaches?: Record<string, SourceCache> };
  }).style?.sourceCaches?.openmaptiles;
  const tiles = cache?._tiles;
  const out: TileId[] = [];
  if (!tiles) return out;
  const renderable = cache.getRenderableIds?.();
  const keys = renderable && renderable.length ? renderable : Object.keys(tiles);
  for (const key of keys) {
    const tile = tiles[key];
    const id = tile?.tileID?.canonical;
    if (!id || (tile.state && tile.state !== 'loaded')) continue;
    out.push({ z: id.z, x: id.x, y: id.y });
  }
  return out;
}

function tileTemplate(map: MapLibreMap): string | null {
  const source = map.getSource('openmaptiles') as { tiles?: string[] } | undefined;
  const direct = source?.tiles?.[0];
  if (direct && direct.includes('{z}')) return direct;
  const fromStyle = (map.getStyle()?.sources?.openmaptiles as { tiles?: string[] } | undefined)?.tiles?.[0];
  return fromStyle && fromStyle.includes('{z}') ? fromStyle : null;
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
    const rawId = feature.id || props.osm_id || props.osmid || props.id;
    const id = rawId ? String(rawId) : undefined;
    const geometry = feature.toGeoJSON(tile.x, tile.y, tile.z).geometry as { type?: string; coordinates?: unknown };
    for (const ring of ringsOf(geometry)) {
      if (ring.length >= 4) rows.push({ ring, props, id, zoom: tile.z });
    }
  }
  return rows;
}

/** True when the camera sits inside a bounds box. A ray that misses the mesh can report a box in another state. */
export function boundsContain(west: number, south: number, east: number, north: number, lng: number, lat: number): boolean {
  return west <= lng && east >= lng && south <= lat && north >= lat;
}

/**
 * The pitched camera's geographic bounds run out to the horizon, which is a
 * much bigger box than the ground the masses actually draw. Tiles are limited
 * to that ground disk so the town arrives before empty land past the view.
 * A bounds box that does not contain the camera (the unproject hit a flat
 * plane far from the view) is ignored, or the intersection is empty and the
 * town never requests a building tile.
 */
function massView(map: MapLibreMap): ViewBounds {
  const bounds = map.getBounds();
  const center = map.getCenter();
  const canvas = map.getCanvas();
  const radius = visibleMassRadiusM(
    map.getZoom(),
    map.getPitch(),
    center.lat,
    canvas?.clientWidth || 1280,
    canvas?.clientHeight || 800,
  );
  const dLat = radius / 111320;
  const dLng = radius / (111320 * Math.max(0.2, Math.cos((center.lat * Math.PI) / 180)));
  const disk = {
    west: center.lng - dLng,
    east: center.lng + dLng,
    south: center.lat - dLat,
    north: center.lat + dLat,
  };
  if (map.getPitch() >= 20 || !boundsContain(bounds.getWest(), bounds.getSouth(), bounds.getEast(), bounds.getNorth(), center.lng, center.lat)) {
    return disk;
  }
  const view = {
    west: Math.max(bounds.getWest(), disk.west),
    east: Math.min(bounds.getEast(), disk.east),
    south: Math.max(bounds.getSouth(), disk.south),
    north: Math.min(bounds.getNorth(), disk.north),
  };
  if (view.west >= view.east || view.south >= view.north) return disk;
  return view;
}

function tileDistance(tile: TileId, lng: number, lat: number): number {
  const box = tileBounds(tile);
  const dx = (box.west + box.east) / 2 - lng;
  const dy = (box.south + box.north) / 2 - lat;
  return dx * dx + dy * dy;
}

export function buildingTilesPending(map: MapLibreMap): boolean {
  const template = tileTemplate(map);
  if (!template) return false;
  return buildingTilesForView(readLoaded(map), massView(map)).some((tile) => !cache.has(tileKey(tile)));
}

/** Fetch any zoom-14 building tiles the view is missing. `onUpdate` runs after new tiles land. */
export function ensureBuildingTiles(map: MapLibreMap, onUpdate: () => void): void {
  notify = onUpdate;
  const template = tileTemplate(map);
  if (!template) return;
  const center = map.getCenter();
  const missing = buildingTilesForView(readLoaded(map), massView(map)).filter((tile) => {
    const key = tileKey(tile);
    return !cache.has(key) && !inflight.has(key);
  });
  missing.sort((a, b) => tileDistance(a, center.lng, center.lat) - tileDistance(b, center.lng, center.lat));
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
