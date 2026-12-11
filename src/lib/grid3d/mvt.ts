/**
 * A small Mapbox Vector Tile writer.
 * Geometries are stored in full, even when they cross the tile edge, so a
 * catenary span is not clipped into two pieces. The client dedupes by id.
 */

import { PbfWriter } from 'pbf';
import { GRID3D_TILE_EXTENT } from './tileSchema';

export type LngLat = [number, number];

export type MvtGeom =
  | { type: 1; points: LngLat[] }
  | { type: 2; lines: LngLat[][] }
  | { type: 3; rings: LngLat[][] };

export type MvtFeature = {
  id?: number;
  geom: MvtGeom;
  properties: Record<string, string | number>;
};

type Value = string | number;

export function encodeMvt(layers: Record<string, MvtFeature[]>, z: number, x: number, y: number): Uint8Array {
  const pbf = new PbfWriter();
  for (const [name, features] of Object.entries(layers)) {
    if (!features.length) continue;
    pbf.writeMessage(3, writeLayer, { name, features, z, x, y });
  }
  return pbf.finish();
}

export function lngLatToTilePixel(lng: number, lat: number, z: number, x: number, y: number): [number, number] {
  const scale = GRID3D_TILE_EXTENT * 2 ** z;
  const gx = ((lng + 180) / 360) * scale;
  const latRad = (lat * Math.PI) / 180;
  const gy = (1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2 * scale;
  return [Math.round(gx - x * GRID3D_TILE_EXTENT), Math.round(gy - y * GRID3D_TILE_EXTENT)];
}

export function tilesCovering(coords: LngLat[], z: number): { x: number; y: number }[] {
  if (!coords.length) return [];
  let west = Infinity;
  let east = -Infinity;
  let south = Infinity;
  let north = -Infinity;
  for (const [lng, lat] of coords) {
    west = Math.min(west, lng);
    east = Math.max(east, lng);
    south = Math.min(south, lat);
    north = Math.max(north, lat);
  }
  const n = 2 ** z;
  const x0 = clamp(Math.floor(((west + 180) / 360) * n), 0, n - 1);
  const x1 = clamp(Math.floor(((east + 180) / 360) * n), 0, n - 1);
  const yNorth = tileY(north, n);
  const ySouth = tileY(south, n);
  const y0 = Math.min(yNorth, ySouth);
  const y1 = Math.max(yNorth, ySouth);
  const out: { x: number; y: number }[] = [];
  for (let x = x0; x <= x1; x++) {
    for (let y = y0; y <= y1; y++) out.push({ x, y });
  }
  return out;
}

function tileY(lat: number, n: number): number {
  const latRad = (lat * Math.PI) / 180;
  const y = Math.floor((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2 * n);
  return clamp(y, 0, n - 1);
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

function writeLayer(layer: { name: string; features: MvtFeature[]; z: number; x: number; y: number }, pbf: PbfWriter): void {
  const keys: string[] = [];
  const values: Value[] = [];
  const keyIndex = new Map<string, number>();
  const valueIndex = new Map<string, number>();
  const prepared = layer.features.map((feature) => {
    const tags: number[] = [];
    for (const [key, raw] of Object.entries(feature.properties)) {
      if (raw == null || raw === '') continue;
      const value = typeof raw === 'number' && Number.isFinite(raw) ? raw : String(raw);
      let ki = keyIndex.get(key);
      if (ki == null) {
        ki = keys.length;
        keys.push(key);
        keyIndex.set(key, ki);
      }
      const token = typeof value === 'number' ? `n:${value}` : `s:${value}`;
      let vi = valueIndex.get(token);
      if (vi == null) {
        vi = values.length;
        values.push(value);
        valueIndex.set(token, vi);
      }
      tags.push(ki, vi);
    }
    return { feature, tags, geometry: encodeGeom(feature.geom, layer.z, layer.x, layer.y) };
  });

  pbf.writeStringField(1, layer.name);
  for (const row of prepared) pbf.writeMessage(2, writeFeature, row);
  for (const key of keys) pbf.writeStringField(3, key);
  for (const value of values) pbf.writeMessage(4, writeValue, value);
  pbf.writeVarintField(5, GRID3D_TILE_EXTENT);
  pbf.writeVarintField(15, 2);
}

function writeFeature(row: { feature: MvtFeature; tags: number[]; geometry: number[] }, pbf: PbfWriter): void {
  if (row.feature.id != null && row.feature.id > 0) pbf.writeVarintField(1, row.feature.id);
  if (row.tags.length) pbf.writePackedVarint(2, row.tags);
  pbf.writeVarintField(3, row.feature.geom.type);
  if (row.geometry.length) pbf.writePackedVarint(4, row.geometry);
}

function writeValue(value: Value, pbf: PbfWriter): void {
  if (typeof value === 'string') {
    pbf.writeStringField(1, value);
    return;
  }
  if (Number.isInteger(value) && value >= 0 && value < 2 ** 31) {
    pbf.writeVarintField(4, value);
    return;
  }
  pbf.writeDoubleField(3, value);
}

function encodeGeom(geom: MvtGeom, z: number, x: number, y: number): number[] {
  const cmd = (id: number, count: number) => (id & 7) | (count << 3);
  const zig = (n: number) => (n << 1) ^ (n >> 31);
  const out: number[] = [];
  let cx = 0;
  let cy = 0;
  const move = (coord: LngLat) => {
    const [px, py] = lngLatToTilePixel(coord[0], coord[1], z, x, y);
    out.push(zig(px - cx), zig(py - cy));
    cx = px;
    cy = py;
  };
  if (geom.type === 1) {
    if (!geom.points.length) return out;
    out.push(cmd(1, geom.points.length));
    for (const point of geom.points) move(point);
    return out;
  }
  const lines = geom.type === 2 ? geom.lines : geom.rings;
  for (const line of lines) {
    if (line.length < 2) continue;
    out.push(cmd(1, 1));
    move(line[0]);
    out.push(cmd(2, line.length - 1));
    for (let i = 1; i < line.length; i++) move(line[i]);
    if (geom.type === 3) out.push(cmd(7, 1));
  }
  return out;
}
