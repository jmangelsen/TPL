import { VectorTile } from '@mapbox/vector-tile';
import { ScatterplotLayer } from '@deck.gl/layers';
import type { Map } from 'maplibre-gl';
import { PbfReader } from 'pbf';
import { DC3D_CAMPUSES } from '../../data/dc3d/campuses';
import { toneFromUnit } from './blackMarble';
import { insideMappedLamps } from '../places/localExtract';
import { sampleSeatingTerrain } from './drawnElevation';
import { snapRoadEdge } from './roadSeat';
import { bumpCityRefresh } from './cityRefresh';
import { syncHorizonMarble } from './night';
import { setNightDeckLayers } from './nightBridge';
import {
  lightsPerTile,
  pointLightsOn,
  cityRadianceFromLuma,
  radianceUnitFromLuma,
  ringCentroid,
  roadKind,
  roadLights,
  siteLight,
  capByTile,
  fadeLamp,
  groundMeters,
  horizonSeam,
  roadTileCovered,
  horizonTileZoom,
  lampReach,
  lngLatToTile,
  marbleBeyondLamps,
  distanceOpacity,
  LAMP_HARD_CAP,
  lampChunkSize,
  chunkPairs,
  limitLamps,
  premultiplyLamp,
  usableGround,
  type LampField,
  type LineBounds,
  type NightPoint,
} from './nightPoints';

interface SrcFeature {
  geometry?: { type: string; coordinates: unknown };
  properties?: Record<string, unknown> | null;
}

interface Seated {
  position: [number, number, number];
  color: [number, number, number, number];
  radius: number;
}

type Cached =
  | { kind: 'road'; cls: string; line: [number, number][]; horizon: boolean }
  | { kind: 'site'; site: 'plant' | 'substation' | 'campus' | 'industrial' | 'commercial' | 'building'; lng: number; lat: number };

interface LumaTile {
  width: number;
  height: number;
  unit: Float32Array;
  luma: Float32Array;
}

const GIBS =
  'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_Black_Marble/default/GoogleMapsCompatible_Level8/8';

const featurePoints = new globalThis.Map<string, Cached>();
const horizonFetched = new Set<string>();
const elevations = new globalThis.Map<string, number>();
const lumaTiles = new globalThis.Map<string, LumaTile | null>();
let timer = 0;
let wasOn = false;
let stamp = '';
let generation = 0;
let needsSeat = false;
let settledDigest = '';
let seatTries = 0;
let warnedZero = false;
const lampListeners = new Set<() => void>();

export type LampPhase = 'off' | 'building' | 'ready';
export interface LampStatus { phase: LampPhase; count: number }

let lampStatus: LampStatus = { phase: 'off', count: 0 };
let boundMap: Map | null = null;
const modeledBuckets: Record<'plant' | 'campus', NightPoint[]> = { plant: [], campus: [] };
const modeledSig: Record<'plant' | 'campus', string> = { plant: '', campus: '' };

function lightSig(points: NightPoint[]): string {
  let hash = points.length;
  for (const point of points) {
    hash = (hash * 33 + Math.round(point.lng * 1e4) + Math.round(point.lat * 1e4) + Math.round((point.liftM ?? 0) * 10)) | 0;
  }
  return String(hash);
}

/** Yard floods, beacons, and entrance glow. They share the lamp layer and the 120k cap. */
export function setModeledNightLights(source: 'plant' | 'campus', points: NightPoint[]): void {
  const next = lightSig(points);
  if (modeledSig[source] === next) return;
  modeledSig[source] = next;
  modeledBuckets[source] = points;
  if (wasOn && boundMap) scheduleRebuild(boundMap, 40);
}

function setLampStatus(phase: LampPhase, count: number): void {
  if (lampStatus.phase === phase && lampStatus.count === count) return;
  lampStatus = { phase, count };
  lampListeners.forEach((fn) => fn());
}

export function getLampStatus(): LampStatus {
  return lampStatus;
}

export function subscribeLampStatus(fn: () => void): () => void {
  lampListeners.add(fn);
  return () => lampListeners.delete(fn);
}

/** Chip text: `0`, `building`, or a grouped count. */
export function lampStatusText(status: LampStatus = getLampStatus()): string {
  if (status.phase === 'building') return 'building';
  return status.count.toLocaleString('en-US');
}

function elementLimit(map: Map): number | null {
  const forced = (globalThis as { __tplMaxElements?: number }).__tplMaxElements;
  if (typeof forced === 'number' && forced > 0) return forced;
  try {
    const gl = (map as Map & { painter?: { context?: { gl?: WebGLRenderingContext } } }).painter?.context?.gl;
    if (!gl) return null;
    const max = gl.getParameter(gl.MAX_ELEMENTS_VERTICES) as number;
    return Number.isFinite(max) && max > 0 ? max : null;
  } catch {
    return null;
  }
}

function featureKey(kind: string, coords: number[][]): string {
  const a = coords[0] ?? [0, 0];
  const b = coords[coords.length - 1] ?? a;
  return `${kind}|${a[0].toFixed(4)}|${a[1].toFixed(4)}|${b[0].toFixed(4)}|${coords.length}`;
}

function remember(key: string, value: Cached): void {
  if (featurePoints.has(key)) return;
  featurePoints.set(key, value);
  if (featurePoints.size <= 24000) return;
  for (const [oldest, item] of featurePoints) {
    if ((item.kind === 'site' && item.site === 'building') || (item.kind === 'road' && item.horizon)) {
      featurePoints.delete(oldest);
      return;
    }
  }
}

function lineStrings(geometry: SrcFeature['geometry']): [number, number][][] {
  if (!geometry) return [];
  if (geometry.type === 'LineString') return [geometry.coordinates as [number, number][]];
  if (geometry.type === 'MultiLineString') return geometry.coordinates as [number, number][][];
  return [];
}

function centroidOf(geometry: SrcFeature['geometry']): [number, number] | null {
  if (!geometry) return null;
  if (geometry.type === 'Point') return geometry.coordinates as [number, number];
  if (geometry.type === 'MultiPoint') {
    const coords = geometry.coordinates as [number, number][];
    return coords[0] ?? null;
  }
  if (geometry.type === 'Polygon') return ringCentroid((geometry.coordinates as number[][][])[0] ?? []);
  if (geometry.type === 'MultiPolygon') {
    const polys = geometry.coordinates as number[][][][];
    return ringCentroid(polys[0]?.[0] ?? []);
  }
  return null;
}

function query(map: Map, source: string, sourceLayer: string, filter?: unknown[]): SrcFeature[] {
  if (!map.getSource(source)) return [];
  try {
    return map.querySourceFeatures(source, {
      sourceLayer,
      filter: filter as never,
    }) as SrcFeature[];
  } catch {
    return [];
  }
}

function ingest(map: Map, zoom: number): void {
  const classes = ['motorway', 'trunk', 'primary', 'secondary'];
  if (zoom >= 11) classes.push('tertiary', 'residential', 'living_street', 'minor');
  if (zoom >= 12) classes.push('service');
  for (const feature of query(map, 'openmaptiles', 'transportation', ['match', ['get', 'class'], classes, true, false])) {
    const cls = String(feature.properties?.class ?? '');
    if (!roadKind(cls)) continue;
    for (const line of lineStrings(feature.geometry)) {
      if (line.length < 2) continue;
      remember(featureKey(`road:${cls}`, line), { kind: 'road', cls, line, horizon: false });
    }
  }
  if (zoom >= 12) {
    for (const feature of query(map, 'openmaptiles', 'building')) {
      const center = centroidOf(feature.geometry);
      if (!center) continue;
      remember(featureKey('building', [center]), { kind: 'site', site: 'building', lng: center[0], lat: center[1] });
    }
    for (const feature of query(map, 'openmaptiles', 'landuse', ['match', ['get', 'class'], ['commercial', 'retail'], true, false])) {
      const center = centroidOf(feature.geometry);
      if (!center) continue;
      remember(featureKey('commercial', [center]), { kind: 'site', site: 'commercial', lng: center[0], lat: center[1] });
    }
  }
  if (zoom >= 10) {
    for (const feature of query(map, 'openmaptiles', 'landuse', ['==', ['get', 'class'], 'industrial'])) {
      const center = centroidOf(feature.geometry);
      if (!center) continue;
      remember(featureKey('industrial', [center]), { kind: 'site', site: 'industrial', lng: center[0], lat: center[1] });
    }
    for (const feature of query(map, 'tpl-power-tiles', 'plants')) {
      const center = centroidOf(feature.geometry);
      if (!center) continue;
      remember(featureKey('plant', [center]), { kind: 'site', site: 'plant', lng: center[0], lat: center[1] });
    }
    for (const feature of query(map, 'tpl-power-tiles', 'substations')) {
      const center = centroidOf(feature.geometry);
      if (!center) continue;
      remember(featureKey('sub', [center]), { kind: 'site', site: 'substation', lng: center[0], lat: center[1] });
    }
  }
  for (const campus of DC3D_CAMPUSES) {
    remember(`campus|${campus.id}`, { kind: 'site', site: 'campus', lng: campus.lon, lat: campus.lat });
  }
}

function boundsAround(lng: number, lat: number, radiusM: number): LineBounds {
  const latR = lat * Math.PI / 180;
  const dLng = radiusM / (111320 * Math.max(0.2, Math.cos(latR)));
  const dLat = radiusM / 110540;
  return {
    west: lng - dLng,
    east: lng + dLng,
    south: lat - dLat,
    north: lat + dLat,
  };
}

/** Ground distance from the camera center to the top of the pitched view. */
function visibleFarMeters(map: Map): number {
  const canvas = map.getCanvas();
  const w = canvas.clientWidth || canvas.width || 1;
  const h = canvas.clientHeight || canvas.height || 1;
  const center = map.getCenter();
  let far = 0;
  for (const [px, py] of [[w * 0.5, 3], [w * 0.18, 6], [w * 0.82, 6], [w * 0.5, h * 0.18]]) {
    try {
      const ll = map.unproject([px, py]);
      const d = groundMeters(center.lng, center.lat, ll.lng, ll.lat);
      if (Number.isFinite(d) && d < 250_000) far = Math.max(far, d);
    } catch {
      /* the ray missed the ground */
    }
  }
  return far;
}

function lampView(map: Map): { field: LampField; box: LineBounds } {
  const center = map.getCenter();
  const reach = lampReach(map.getZoom(), map.getPitch(), center.lat, visibleFarMeters(map));
  const field: LampField = { ...reach, lng: center.lng, lat: center.lat };
  const view = boundsAround(center.lng, center.lat, field.outerM * 1.25);
  let box = view;
  try {
    const b = map.getBounds();
    const limit = 1.15;
    box = {
      west: Math.max(view.west, Math.max(center.lng - limit, b.getWest())),
      east: Math.min(view.east, Math.min(center.lng + limit, b.getEast())),
      south: Math.max(view.south, Math.max(center.lat - limit, b.getSouth())),
      north: Math.min(view.north, Math.min(center.lat + limit, b.getNorth())),
    };
    if (box.east <= box.west || box.north <= box.south) box = view;
  } catch {
    box = view;
  }
  return { field, box };
}

/** Horizon roads past the loaded vector tiles, so ribbons don't stop on a tile edge. */
export function horizonRoadLines(map: Map): { cls: string; line: [number, number][] }[] {
  const loaded = loadedRoadTiles(map);
  const out: { cls: string; line: [number, number][] }[] = [];
  for (const item of featurePoints.values()) {
    if (item.kind !== 'road' || !item.horizon) continue;
    const mid = item.line[Math.floor(item.line.length / 2)];
    if (!mid) continue;
    if (loaded.size && roadTileCovered(mid[0], mid[1], loaded)) continue;
    out.push({ cls: item.cls, line: item.line });
  }
  return out;
}

function tilesCovering(box: LineBounds, z: number): { x: number; y: number }[] {
  const nw = lngLatToTile(box.west, box.north, z);
  const se = lngLatToTile(box.east, box.south, z);
  const out: { x: number; y: number }[] = [];
  for (let x = nw.x; x <= se.x; x++) {
    for (let y = nw.y; y <= se.y; y++) out.push({ x, y });
  }
  return out;
}

function loadedRoadTiles(map: Map): Set<string> {
  const style = (map as unknown as {
    style?: { sourceCaches?: Record<string, { _tiles?: Record<string, { state?: string; tileID?: { canonical?: { z: number; x: number; y: number } } }> }> };
  }).style;
  const tiles = style?.sourceCaches?.openmaptiles?._tiles;
  const keys = new Set<string>();
  if (!tiles) return keys;
  for (const tile of Object.values(tiles)) {
    const id = tile.tileID?.canonical;
    if (!id || (tile.state && tile.state !== 'loaded')) continue;
    keys.add(`${id.z}/${id.x}/${id.y}`);
  }
  return keys;
}

function tileTemplate(map: Map): string | null {
  const source = map.getSource('openmaptiles') as { tiles?: string[] } | undefined;
  const template = source?.tiles?.[0];
  return template && template.includes('{z}') ? template : null;
}

async function loadHorizonRoads(map: Map, box: LineBounds, zoom: number, loaded: Set<string>): Promise<void> {
  const template = tileTemplate(map);
  if (!template) return;
  const hz = horizonTileZoom(zoom);
  const wanted = tilesCovering(box, hz).filter((tile) => {
    const key = `${hz}/${tile.x}/${tile.y}`;
    if (horizonFetched.has(key)) return false;
    if (loaded.has(key)) return false;
    return true;
  }).slice(0, 18);
  await Promise.all(wanted.map(async (tile) => {
    const key = `${hz}/${tile.x}/${tile.y}`;
    horizonFetched.add(key);
    try {
      const url = template
        .replace('{z}', String(hz))
        .replace('{x}', String(tile.x))
        .replace('{y}', String(tile.y));
      const response = await fetch(url);
      if (!response.ok) {
        horizonFetched.delete(key);
        return;
      }
      const tileData = new VectorTile(new PbfReader(new Uint8Array(await response.arrayBuffer())));
      const layer = tileData.layers.transportation;
      if (!layer) return;
      for (let i = 0; i < layer.length; i++) {
        const feature = layer.feature(i);
        const cls = String(feature.properties.class ?? '');
        if (!roadKind(cls)) continue;
        const geometry = feature.toGeoJSON(tile.x, tile.y, hz).geometry;
        const lines = geometry.type === 'LineString'
          ? [geometry.coordinates as [number, number][]]
          : geometry.type === 'MultiLineString'
            ? geometry.coordinates as [number, number][][]
            : [];
        for (const line of lines) {
          if (line.length < 2) continue;
          remember(`hz:${key}:${i}:${line.length}`, { kind: 'road', cls, line, horizon: true });
        }
      }
    } catch {
      horizonFetched.delete(key);
    }
  }));
}

function z8(lng: number, lat: number): { x: number; y: number; u: number; v: number } {
  const n = 256;
  const gx = ((lng + 180) / 360) * n;
  const latR = (lat * Math.PI) / 180;
  const gy = ((1 - Math.log(Math.tan(latR) + 1 / Math.cos(latR)) / Math.PI) / 2) * n;
  const x = Math.floor(gx);
  const y = Math.floor(gy);
  return { x, y, u: gx - x, v: gy - y };
}

async function loadLuma(x: number, y: number): Promise<LumaTile | null> {
  const key = `${x}/${y}`;
  if (lumaTiles.has(key)) return lumaTiles.get(key) ?? null;
  try {
    const response = await fetch(`${GIBS}/${y}/${x}.png`);
    if (!response.ok) {
      lumaTiles.set(key, null);
      return null;
    }
    const bitmap = await createImageBitmap(await response.blob());
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      bitmap.close();
      lumaTiles.set(key, null);
      return null;
    }
    ctx.drawImage(bitmap, 0, 0);
    bitmap.close();
    const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const unit = new Float32Array(canvas.width * canvas.height);
    const luma = new Float32Array(canvas.width * canvas.height);
    for (let i = 0, p = 0; i < image.data.length; i += 4, p++) {
      luma[p] = 0.2126 * image.data[i] + 0.7152 * image.data[i + 1] + 0.0722 * image.data[i + 2];
      unit[p] = cityRadianceFromLuma(luma[p]);
    }
    const tile = { width: canvas.width, height: canvas.height, unit, luma };
    lumaTiles.set(key, tile);
    return tile;
  } catch {
    lumaTiles.set(key, null);
    return null;
  }
}

async function radianceFor(box: LineBounds): Promise<(lng: number, lat: number) => number> {
  const corners = [
    z8(box.west, box.south),
    z8(box.east, box.south),
    z8(box.west, box.north),
    z8(box.east, box.north),
  ];
  const wanted = new globalThis.Map<string, { x: number; y: number }>();
  for (const corner of corners) wanted.set(`${corner.x}/${corner.y}`, corner);
  await Promise.all([...wanted.values()].map((tile) => loadLuma(tile.x, tile.y)));
  return (lng, lat) => {
    const { x, y, u, v } = z8(lng, lat);
    const tile = lumaTiles.get(`${x}/${y}`);
    if (!tile) return 0.45;
    const px = Math.min(tile.width - 1, Math.max(0, Math.floor(u * tile.width)));
    const py = Math.min(tile.height - 1, Math.max(0, Math.floor(v * tile.height)));
    return tile.unit[py * tile.width + px];
  };
}

function sampleLuma(lng: number, lat: number): number {
  const { x, y, u, v } = z8(lng, lat);
  const tile = lumaTiles.get(`${x}/${y}`);
  if (!tile) return 0;
  const px = Math.min(tile.width - 1, Math.max(0, Math.floor(u * tile.width)));
  const py = Math.min(tile.height - 1, Math.max(0, Math.floor(v * tile.height)));
  return tile.luma[py * tile.width + px];
}

function visiblePoints(
  zoom: number,
  box: LineBounds,
  field: LampField,
  loaded: Set<string>,
  radiance: (lng: number, lat: number) => number,
): NightPoint[] {
  const gathered: NightPoint[] = [];
  const place = (point: NightPoint, horizon: boolean): void => {
    const seam = horizonSeam(point.lng, point.lat, loaded);
    const live = loaded.size === 0 || roadTileCovered(point.lng, point.lat, loaded);
    const weight = horizon ? seam : (live ? 1 - seam : 0);
    if (weight < 0.04) return;
    gathered.push(weight > 0.98 ? point : fadeLamp(point, weight));
  };
  for (const item of featurePoints.values()) {
    if (item.kind === 'road') {
      for (const point of roadLights(item.cls, item.line, zoom, 0, radiance, box, field)) {
        if (insideMappedLamps(point.lng, point.lat)) continue;
        place(point, item.horizon);
      }
      continue;
    }
    if (item.lng < box.west || item.lng > box.east || item.lat < box.south || item.lat > box.north) continue;
    const light = siteLight(item.site, item.lng, item.lat, zoom, radiance);
    if (!light) continue;
    const dist = groundMeters(field.lng, field.lat, light.lng, light.lat);
    const opacity = distanceOpacity(dist, field.fullM, field.outerM);
    if (opacity < 0.04) continue;
    place(fadeLamp(light, opacity), false);
  }
  for (const point of modeledBuckets.plant.concat(modeledBuckets.campus)) {
    if (zoom < point.minZoom) continue;
    if (point.lng < box.west || point.lng > box.east || point.lat < box.south || point.lat > box.north) continue;
    const dist = groundMeters(field.lng, field.lat, point.lng, point.lat);
    const opacity = distanceOpacity(dist, field.fullM, field.outerM);
    if (opacity < 0.04) continue;
    gathered.push(opacity > 0.98 ? point : fadeLamp(point, opacity));
  }
  return capByTile(gathered, lightsPerTile(zoom));
}

function paintHorizon(map: Map, box: LineBounds, field: LampField, night: number): void {
  const size = 160;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return;
  const image = ctx.createImageData(size, size);
  const spanLng = box.east - box.west;
  const spanLat = box.north - box.south;
  if (spanLng <= 0 || spanLat <= 0) return;
  for (let y = 0; y < size; y++) {
    const lat = box.north - (y / (size - 1)) * spanLat;
    for (let x = 0; x < size; x++) {
      const lng = box.west + (x / (size - 1)) * spanLng;
      const mask = marbleBeyondLamps(groundMeters(field.lng, field.lat, lng, lat), field.fullM, field.outerM) * night;
      if (mask < 0.03) continue;
      const tone = toneFromUnit(radianceUnitFromLuma(sampleLuma(lng, lat)));
      const i = (y * size + x) * 4;
      image.data[i] = tone[0];
      image.data[i + 1] = tone[1];
      image.data[i + 2] = tone[2];
      image.data[i + 3] = Math.round(tone[3] * mask);
    }
  }
  ctx.putImageData(image, 0, 0);
  const token = generation;
  void createImageBitmap(canvas).then((bitmap) => {
    if (token !== generation || !wasOn) {
      bitmap.close();
      return;
    }
    syncHorizonMarble(map, [
      [box.west, box.north],
      [box.east, box.north],
      [box.east, box.south],
      [box.west, box.south],
    ], bitmap);
  }).catch(() => { /* the next rebuild paints again */ });
}

function drawnAt(map: Map, lng: number, lat: number): number | null {
  const drawn = sampleSeatingTerrain(map, lng, lat);
  if (drawn != null && Number.isFinite(drawn)) return drawn;
  try {
    const queried = map.queryTerrainElevation([lng, lat]);
    return queried != null && Number.isFinite(queried) ? queried : null;
  } catch {
    return null;
  }
}

function seat(map: Map, points: NightPoint[], field: LampField): { out: Seated[]; missed: number; fallbacks: number } {
  const out: Seated[] = [];
  let missed = 0;
  let fallbacks = 0;
  const center = usableGround(drawnAt(map, field.lng, field.lat), null);
  for (const point of points) {
    const lift = point.liftM ?? 0;
    if (!point.fixed) {
      const edge = snapRoadEdge(point.lng, point.lat, 18);
      if (edge) {
        const position: [number, number, number] = [edge.lng, edge.lat, edge.z + 2.5 + lift];
        out.push({ position, color: point.halo, radius: point.haloPx });
        out.push({ position, color: point.core, radius: point.corePx });
        continue;
      }
    }
    const qx = Math.round(point.lng / 0.00045) * 0.00045;
    const qy = Math.round(point.lat / 0.00045) * 0.00045;
    const key = `${qx.toFixed(5)}|${qy.toFixed(5)}`;
    let z = elevations.get(key);
    let fallback = false;
    if (z == null) {
      const raw = drawnAt(map, qx, qy);
      const sampled = usableGround(raw, center);
      if (sampled == null) {
        missed += 1;
        continue;
      }
      fallback = raw == null || (Math.abs(raw) < 1 && center != null && center > 30);
      z = sampled;
      if (!fallback) {
        if (elevations.size > 20000) elevations.clear();
        elevations.set(key, z);
      }
    }
    if (fallback) fallbacks += 1;
    const position: [number, number, number] = [point.lng, point.lat, z + 2.5 + lift];
    out.push({ position, color: point.halo, radius: point.haloPx });
    out.push({ position, color: point.core, radius: point.corePx });
  }
  return { out, missed, fallbacks };
}

const LAMP_BLEND = {
  depthCompare: 'less-equal' as const,
  depthWriteEnabled: false,
  blend: true,
  blendColorOperation: 'add' as const,
  blendColorSrcFactor: 'one' as const,
  blendColorDstFactor: 'one' as const,
  blendAlphaOperation: 'add' as const,
  blendAlphaSrcFactor: 'one' as const,
  blendAlphaDstFactor: 'one' as const,
};

function publish(map: Map, data: Seated[], note: string): void {
  const lamps = Math.round(data.length / 2);
  const first = data[0];
  const last = data[data.length - 1];
  const next = `${lamps}|${first?.position[2] ?? 0}|${last?.position[1] ?? 0}|${note}`;
  (globalThis as { __tplNightLights?: number }).__tplNightLights = lamps;
  setLampStatus(wasOn ? 'ready' : 'off', lamps);
  if (next === stamp) return;
  stamp = next;
  if (!data.length) {
    setNightDeckLayers([]);
    return;
  }
  const chunks = chunkPairs(data, lampChunkSize(elementLimit(map)));
  try {
    setNightDeckLayers(chunks.map((rows, index) => {
      // Scatterplot's prop type omits material. Pass it in the constructor so the
      // frozen props object already carries unlit. Assigning it afterwards throws.
      return new ScatterplotLayer<Seated>({
        id: `tpl-night-points-${index}`,
        data: rows,
        pickable: false,
        stroked: false,
        radiusUnits: 'pixels',
        radiusMinPixels: 1.8,
        getPosition: (d) => d.position,
        getFillColor: (d) => premultiplyLamp(d.color),
        getRadius: (d) => d.radius,
        parameters: LAMP_BLEND,
        material: {
          unlit: true,
          ambient: 1,
          diffuse: 0,
          shininess: 1,
          specularColor: [0, 0, 0],
        },
      } as ConstructorParameters<typeof ScatterplotLayer<Seated>>[0]);
    }));
  } catch (err) {
    console.warn('[night] lamp layer failed', err);
    setNightDeckLayers([]);
  }
}

function scheduleRebuild(map: Map, delay: number): void {
  if (timer) window.clearTimeout(timer);
  timer = window.setTimeout(() => {
    timer = 0;
    void rebuild(map);
  }, delay);
}

/**
 * Vector tiles and the DEM often arrive after the camera has already settled.
 * A single rebuild at that moment keeps whatever subset was loaded and the
 * street grid stays a handful of dots. Refresh when those sources get content,
 * and once more on idle if elevations were still missing.
 */
function hookTileLoads(map: Map): void {
  const host = map as Map & { __tplNightHooked?: boolean };
  if (host.__tplNightHooked) return;
  host.__tplNightHooked = true;
  map.on('sourcedata', (event) => {
    if (!wasOn) return;
    const update = event as { sourceId?: string; sourceDataType?: string };
    if (update.sourceDataType && update.sourceDataType !== 'content') return;
    const terrainSource = map.getTerrain()?.source;
    if (
      update.sourceId !== 'openmaptiles'
      && update.sourceId !== 'tpl-power-tiles'
      && update.sourceId !== terrainSource
    ) return;
    scheduleRebuild(map, 200);
  });
  map.on('idle', () => {
    if (!wasOn || !needsSeat) return;
    scheduleRebuild(map, 40);
  });
}

function cachedRadiance(box: LineBounds): (lng: number, lat: number) => number {
  const sample = z8((box.west + box.east) / 2, (box.south + box.north) / 2);
  if (!lumaTiles.has(`${sample.x}/${sample.y}`)) return () => 0.55;
  return (lng, lat) => {
    const { x, y, u, v } = z8(lng, lat);
    const tile = lumaTiles.get(`${x}/${y}`);
    if (!tile) return 0.55;
    const px = Math.min(tile.width - 1, Math.max(0, Math.floor(u * tile.width)));
    const py = Math.min(tile.height - 1, Math.max(0, Math.floor(v * tile.height)));
    return tile.unit[py * tile.width + px];
  };
}

function emit(map: Map, zoom: number, box: LineBounds, field: LampField, loaded: Set<string>, radiance: (lng: number, lat: number) => number, note: string): { lamps: number; missed: number; fallbacks: number } {
  const gathered = visiblePoints(zoom, box, field, loaded, radiance);
  const limited = limitLamps(gathered, field, LAMP_HARD_CAP);
  if (limited.length < gathered.length && (note === 'toggle' || note === 'quick')) {
    console.warn(`[night] lamps capped at ${LAMP_HARD_CAP.toLocaleString('en-US')} of ${gathered.length.toLocaleString('en-US')}`);
  }
  const seated = seat(map, limited, field);
  publish(map, seated.out, note);
  const lamps = Math.round(seated.out.length / 2);
  if (!lamps && (note === 'toggle' || note === 'quick')) {
    console.warn('[night] lamps: 0', {
      zoom: Number(zoom.toFixed(2)),
      features: featurePoints.size,
      gathered: gathered.length,
      missed: seated.missed,
      loadedTiles: loaded.size,
    });
  } else if (lamps && seated.fallbacks > lamps * 0.5 && note === 'toggle') {
    console.warn('[night] lamps using camera elevation', { lamps, fallbacks: seated.fallbacks });
  }
  return { lamps, missed: seated.missed, fallbacks: seated.fallbacks };
}

async function rebuild(map: Map): Promise<void> {
  const token = ++generation;
  if (!wasOn) return;
  const zoom = map.getZoom();
  const { field, box } = lampView(map);
  const digest = `${zoom.toFixed(1)}|${map.getPitch().toFixed(0)}|${field.outerM.toFixed(0)}|${box.west.toFixed(2)}|${box.south.toFixed(2)}`;
  try {
    ingest(map, zoom);
    const loaded = loadedRoadTiles(map);
    // Paint from tiles already on the map before any network fetch, so N shows lamps within a frame.
    const quick = emit(map, zoom, box, field, loaded, cachedRadiance(box), 'quick');
    paintHorizon(map, box, field, 1);
    if (quick.lamps > 0 && quick.missed < Math.max(8, quick.lamps * 0.45) && quick.fallbacks < quick.lamps * 0.5) {
      seatTries = 0;
      needsSeat = false;
    } else {
      seatTries += 1;
      needsSeat = seatTries < 12 || quick.lamps === 0;
      if (quick.lamps === 0 && seatTries < 12) scheduleRebuild(map, 280);
    }
    await loadHorizonRoads(map, box, zoom, loaded);
    bumpCityRefresh();
    if (token !== generation || !wasOn) return;
    const ready = `${digest}|${featurePoints.size}|${loaded.size}`;
    const radiance = await radianceFor(box);
    if (token !== generation || !wasOn) return;
    const full = emit(map, zoom, box, field, loadedRoadTiles(map), radiance, ready);
    paintHorizon(map, box, field, 1);
    if (full.lamps > 0 && full.missed < Math.max(8, full.lamps * 0.45)) {
      seatTries = 0;
      needsSeat = full.fallbacks > full.lamps * 0.5;
      settledDigest = ready;
      warnedZero = false;
      return;
    }
    settledDigest = '';
    needsSeat = true;
    if (full.lamps === 0 && !warnedZero) warnedZero = true;
  } catch (err) {
    console.warn('[night] lamp rebuild failed', err);
    setLampStatus('ready', 0);
  }
}

/** Drop cached ground heights and seat lamps on the latest road edges. */
export function reseatLamps(map: Map): void {
  elevations.clear();
  stamp = '';
  if (!wasOn) return;
  scheduleRebuild(map, 30);
}

/** Rebuild immediately when night turns on, then again when the camera settles. */
export function syncNightPoints(map: Map, night: number, cityLights: boolean): void {
  boundMap = map;
  const zoom = map.getZoom();
  const on = pointLightsOn(zoom, night, cityLights);
  if (!on) {
    if (timer) window.clearTimeout(timer);
    timer = 0;
    generation += 1;
    if (wasOn) {
      wasOn = false;
      stamp = '';
      needsSeat = false;
      settledDigest = '';
      seatTries = 0;
      warnedZero = false;
      (globalThis as { __tplNightLights?: number }).__tplNightLights = 0;
      setNightDeckLayers([]);
      setLampStatus('off', 0);
      syncHorizonMarble(map, null);
    }
    return;
  }
  hookTileLoads(map);
  const first = !wasOn;
  wasOn = true;
  needsSeat = true;
  settledDigest = '';
  if (first) {
    seatTries = 0;
    warnedZero = false;
    setLampStatus('building', 0);
    console.warn('[night] lamps: building');
    try {
      const view = lampView(map);
      ingest(map, zoom);
      emit(map, zoom, view.box, view.field, loadedRoadTiles(map), cachedRadiance(view.box), 'toggle');
    } catch (err) {
      console.warn('[night] lamp rebuild failed', err);
    }
  }
  scheduleRebuild(map, first ? 40 : 180);
}
