/**
 * Read the static PMTiles archive for the current view.
 * The browser never calls Overpass or the USGS feature services.
 */

import { PMTiles } from 'pmtiles';
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import type { PlantDraft, SpanDraft, TowerDraft } from './assemble';
import type { BBox, LngLat } from './geo';
import { GRID3D_TILE_URL, GRID3D_TILE_ZOOM } from './tileSchema';
import { plantFromProps, solarFromProps, spanFromProps, structureFromProps, towerFromProps, turbineFromProps } from './tileCodec';
import type { FootprintHit } from './structures';
import type { SolarArray, WindTurbine } from './usgs';

export type TileBundle = {
  towers: TowerDraft[];
  spans: SpanDraft[];
  plants: PlantDraft[];
  turbines: WindTurbine[];
  solar: SolarArray[];
};

let archive: PMTiles | null = null;

function tiles(): PMTiles {
  if (!archive) archive = new PMTiles(GRID3D_TILE_URL);
  return archive;
}

export async function loadGridTiles(bbox: BBox, signal: AbortSignal): Promise<TileBundle> {
  const source = tiles();
  const header = await source.getHeader();
  const z = Math.min(GRID3D_TILE_ZOOM, header.maxZoom);
  const coords = tilesFor(bbox, z);
  const bundle: TileBundle = { towers: [], spans: [], plants: [], turbines: [], solar: [] };
  const footprints: FootprintHit[] = [];
  const seen = new Set<string>();
  const towerPool: TowerDraft[] = [];
  for (const coord of coords) {
    if (signal.aborted) break;
    const response = await source.getZxy(coord.z, coord.x, coord.y, signal);
    if (!response?.data) continue;
    const tile = new VectorTile(new PbfReader(response.data));
    take(tile, 'towers', coord, seen, (feature) => {
      const point = feature.geometry.type === 'Point' ? feature.geometry.coordinates as number[] : null;
      if (!point) return;
      const row = towerFromProps(feature.properties, point[0], point[1]);
      if (row) towerPool.push(row);
    });
    take(tile, 'spans', coord, seen, (feature) => {
      const path = lineOf(feature.geometry);
      const row = spanFromProps(feature.properties, path);
      if (row && pathHits(path, bbox)) bundle.spans.push(row);
    });
    take(tile, 'plants', coord, seen, (feature) => {
      const rings = ringsOf(feature.geometry);
      const row = plantFromProps(feature.properties, rings);
      if (row && hits(row.centroid[0], row.centroid[1], bbox)) bundle.plants.push(row);
    });
    take(tile, 'structures', coord, seen, (feature) => {
      const rings = ringsOf(feature.geometry);
      const row = structureFromProps(feature.properties, rings[0] || []);
      if (row && hits(row.lng, row.lat, bbox)) footprints.push(row);
    });
    take(tile, 'turbines', coord, seen, (feature) => {
      const point = feature.geometry.type === 'Point' ? feature.geometry.coordinates as number[] : null;
      if (!point) return;
      const row = turbineFromProps(feature.properties, point[0], point[1]);
      if (row && hits(row.lng, row.lat, bbox)) bundle.turbines.push(row);
    });
    take(tile, 'solar', coord, seen, (feature) => {
      const rings = ringsOf(feature.geometry);
      const row = solarFromProps(feature.properties, rings);
      if (row && hits(row.lng, row.lat, bbox)) bundle.solar.push(row);
    });
  }
  const byPlant = new Map<string, FootprintHit[]>();
  for (const hit of footprints) {
    const id = hit.plantId;
    if (!id) continue;
    const list = byPlant.get(id) || [];
    list.push(hit);
    byPlant.set(id, list);
  }
  for (const plant of bundle.plants) {
    const rows = byPlant.get(plant.id);
    if (rows?.length) plant.structures = rows;
  }
  // A span that only clips the view still needs the towers standing on it.
  bundle.towers = towerPool.filter((tower) => hits(tower.lng, tower.lat, bbox) || towerOnSpan(tower, bundle.spans));
  return bundle;
}

function towerOnSpan(tower: TowerDraft, spans: SpanDraft[]): boolean {
  for (const span of spans) {
    for (let i = 1; i < span.path.length; i++) {
      if (metersToSegment(tower.lng, tower.lat, span.path[i - 1], span.path[i]) <= 36) return true;
    }
  }
  return false;
}

function metersToSegment(lng: number, lat: number, a: [number, number], b: [number, number]): number {
  const lat0 = ((lat + a[1] + b[1]) / 3) * Math.PI / 180;
  const mx = 111320 * Math.cos(lat0);
  const my = 110540;
  const px = (lng - a[0]) * mx;
  const py = (lat - a[1]) * my;
  const bx = (b[0] - a[0]) * mx;
  const by = (b[1] - a[1]) * my;
  const len2 = bx * bx + by * by;
  const t = len2 > 0 ? Math.max(0, Math.min(1, (px * bx + py * by) / len2)) : 0;
  const dx = px - bx * t;
  const dy = py - by * t;
  return Math.hypot(dx, dy);
}

type GeoFeature = { geometry: { type: string; coordinates: unknown }; properties: Record<string, unknown> };

function take(
  tile: VectorTile,
  name: string,
  coord: { z: number; x: number; y: number },
  seen: Set<string>,
  push: (feature: GeoFeature) => void,
): void {
  const layer = tile.layers[name];
  if (!layer) return;
  for (let i = 0; i < layer.length; i++) {
    const feature = layer.feature(i);
    const geo = feature.toGeoJSON(coord.x, coord.y, coord.z) as GeoFeature;
    const id = String(geo.properties?.id ?? feature.id ?? '');
    const key = `${name}:${id}`;
    if (id && seen.has(key)) continue;
    if (id) seen.add(key);
    push(geo);
  }
}

function lineOf(geometry: { type: string; coordinates: unknown }): LngLat[] {
  if (geometry.type !== 'LineString') return [];
  return (geometry.coordinates as number[][]).map((pair) => [pair[0], pair[1]]);
}

function ringsOf(geometry: { type: string; coordinates: unknown }): LngLat[][] {
  if (geometry.type === 'Polygon') {
    return (geometry.coordinates as number[][][]).map((ring) => ring.map((pair) => [pair[0], pair[1]] as LngLat));
  }
  if (geometry.type === 'MultiPolygon') {
    const rings: LngLat[][] = [];
    for (const poly of geometry.coordinates as number[][][][]) {
      for (const ring of poly) rings.push(ring.map((pair) => [pair[0], pair[1]]));
    }
    return rings;
  }
  return [];
}

function tilesFor(bbox: BBox, z: number): { z: number; x: number; y: number }[] {
  const n = 2 ** z;
  const x0 = clamp(Math.floor(((bbox.west + 180) / 360) * n), 0, n - 1);
  const x1 = clamp(Math.floor(((bbox.east + 180) / 360) * n), 0, n - 1);
  const y0 = clamp(yOf(bbox.north, n), 0, n - 1);
  const y1 = clamp(yOf(bbox.south, n), 0, n - 1);
  const out: { z: number; x: number; y: number }[] = [];
  for (let x = Math.min(x0, x1); x <= Math.max(x0, x1); x++) {
    for (let y = Math.min(y0, y1); y <= Math.max(y0, y1); y++) out.push({ z, x, y });
  }
  return out;
}

function yOf(lat: number, n: number): number {
  const latRad = (lat * Math.PI) / 180;
  return Math.floor((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2 * n);
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

function hits(lng: number, lat: number, bbox: BBox): boolean {
  const pad = 0.02;
  return lng >= bbox.west - pad && lng <= bbox.east + pad && lat >= bbox.south - pad && lat <= bbox.north + pad;
}

function pathHits(path: LngLat[], bbox: BBox): boolean {
  return path.some((coord) => hits(coord[0], coord[1], bbox));
}
