/**
 * OpenFreeMap / OpenMapTiles vector tiles. Public, no key.
 * Roads, water, buildings, rails, and place names come from one tile.
 */

import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import type { LngLat } from '../grid3d/geo';
import { primaryName } from '../map/labels';
import { isRailClass } from './glow';

export type VectorKind = 'road' | 'rail' | 'water' | 'waterway' | 'building' | 'place' | 'roadName';

export type VectorItem = {
  kind: VectorKind;
  cls: string;
  name: string;
  lines: LngLat[][];
  heightM: number;
};

const ROAD_CLASSES = new Set([
  'motorway', 'trunk', 'primary', 'secondary', 'tertiary',
  'residential', 'living_street', 'minor', 'unclassified', 'service', 'track',
]);

export function readVectorTile(buffer: Uint8Array, z: number, x: number, y: number): VectorItem[] {
  const tile = new VectorTile(new PbfReader(buffer));
  const out: VectorItem[] = [];
  const take = (layerName: string, kindFor: (props: Record<string, unknown>, geom: string) => VectorKind | null) => {
    const layer = tile.layers[layerName];
    if (!layer) return;
    for (let i = 0; i < layer.length; i++) {
      const feature = layer.feature(i);
      const props = feature.properties as Record<string, unknown>;
      const geo = feature.toGeoJSON(x, y, z);
      const geometry = geo.geometry as Geo;
      const kind = kindFor(props, geometry.type);
      if (!kind) continue;
      const lines = linesOf(geometry);
      if (!lines.length) continue;
      const item = {
        kind,
        cls: String(props.class ?? props.subclass ?? ''),
        name: primaryName(String(props.name ?? props['name:latin'] ?? '')),
        heightM: buildingHeight(props),
      };
      // OpenMapTiles stores a whole neighborhood as one MultiPolygon.
      // One item per ring, or the drawer only extrudes the first footprint.
      if (kind === 'building') {
        if (props.hide_3d === true || props.hide_3d === 'true') continue;
        for (const line of lines) {
          if (line.length >= 3) out.push({ ...item, lines: [line] });
        }
        continue;
      }
      out.push({ ...item, lines });
    }
  };
  take('transportation', (props, geom) => {
    if (geom !== 'LineString' && geom !== 'MultiLineString') return null;
    const cls = String(props.class ?? '');
    if (isRailClass(cls)) return 'rail';
    return ROAD_CLASSES.has(cls) ? 'road' : null;
  });
  take('transportation_name', (_props, geom) => (geom === 'LineString' || geom === 'Point' ? 'roadName' : null));
  take('water', (_props, geom) => (geom === 'Polygon' || geom === 'MultiPolygon' ? 'water' : null));
  take('waterway', (props, geom) => {
    if (geom !== 'LineString' && geom !== 'MultiLineString') return null;
    return 'waterway';
  });
  take('building', (_props, geom) => (geom === 'Polygon' || geom === 'MultiPolygon' ? 'building' : null));
  take('place', (_props, geom) => (geom === 'Point' ? 'place' : null));
  return out;
}

function buildingHeight(props: Record<string, unknown>): number {
  const h = Number(props.render_height ?? props.height);
  if (Number.isFinite(h) && h > 2 && h < 400) return h;
  const levels = Number(props.levels ?? props['building:levels']);
  if (Number.isFinite(levels) && levels > 0) return Math.min(120, levels * 3.2);
  return 9;
}

type Geo = { type: string; coordinates: unknown };

function linesOf(geometry: Geo): LngLat[][] {
  if (geometry.type === 'LineString') return [asLine(geometry.coordinates)];
  if (geometry.type === 'MultiLineString') return (geometry.coordinates as unknown[]).map(asLine).filter((line) => line.length >= 2);
  if (geometry.type === 'Polygon') {
    const rings = geometry.coordinates as unknown[];
    return rings.length ? [asLine(rings[0])] : [];
  }
  if (geometry.type === 'MultiPolygon') {
    const polys = geometry.coordinates as unknown[];
    const out: LngLat[][] = [];
    for (const poly of polys) {
      const rings = poly as unknown[];
      if (rings?.length) {
        const line = asLine(rings[0]);
        if (line.length >= 3) out.push(line);
      }
    }
    return out;
  }
  if (geometry.type === 'Point') {
    const pair = geometry.coordinates as number[];
    if (pair && pair.length >= 2) return [[[pair[0], pair[1]]]];
  }
  return [];
}

function asLine(value: unknown): LngLat[] {
  if (!Array.isArray(value)) return [];
  const out: LngLat[] = [];
  for (const pair of value) {
    if (!Array.isArray(pair) || pair.length < 2) continue;
    const lng = Number(pair[0]);
    const lat = Number(pair[1]);
    if (Number.isFinite(lng) && Number.isFinite(lat)) out.push([lng, lat]);
  }
  return out;
}
