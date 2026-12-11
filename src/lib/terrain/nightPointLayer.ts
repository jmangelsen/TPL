import { VectorTile } from '@mapbox/vector-tile';
import { ScatterplotLayer } from '@deck.gl/layers';
import type { Map } from 'maplibre-gl';
import { PbfReader } from 'pbf';
import { DC3D_CAMPUSES } from '../../data/dc3d/campuses';
import { toneFromUnit } from './blackMarble';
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
      for (const point of roadLights(item.cls, item.line, zoom, 0, radiance, box, field)) place(point, item.horizon);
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

function seat(map: Map, points: NightPoint[], field: LampField): { out: Seated[]; missed: number } {
  const out: Seated[] = [];
  let missed = 0;
  let anchor: number | null = null;
  const anchorZ = (): number | null => {
    if (anchor != null) return anchor;
    const key = `${field.lng.toFixed(3)}|${field.lat.toFixed(3)}`;
    const cached = elevations.get(key);
    if (cached != null) {
      anchor = cached;
      return anchor;
    }
    try { anchor = map.queryTerrainElevation([field.lng, field.lat]); } catch { anchor = null; }
    return anchor;
  };
  for (const point of points) {
    const dist = groundMeters(field.lng, field.lat, point.lng, point.lat);
    const qx = Math.round(point.lng / 0.00045) * 0.00045;
    const qy = Math.round(point.lat / 0.00045) * 0.00045;
    const key = `${qx.toFixed(5)}|${qy.toFixed(5)}`;
    let z = elevations.get(key);
    if (z == null) {
      let sampled: number | null = null;
      try { sampled = map.queryTerrainElevation([qx, qy]); } catch { sampled = null; }
      if (sampled == null) {
        const far = dist > field.nearM ? anchorZ() : null;
        if (far == null) {
          missed += 1;
          continue;
        }
        z = far;
      } else {
        z = sampled;
        if (elevations.size > 20000) elevations.clear();
        elevations.set(key, z);
      }
    }
    const position: [number, number, number] = [point.lng, point.lat, z + 2];
    out.push({ position, color: point.halo, radius: point.haloPx });
    out.push({ position, color: point.core, radius: point.corePx });
  }
  return { out, missed };
}

function publish(data: Seated[]): void {
  const first = data[0];
  const last = data[data.length - 1];
  const next = `${data.length}|${first?.position[0] ?? 0}|${first?.position[2] ?? 0}|${last?.position[1] ?? 0}`;
  if (next === stamp) return;
  stamp = next;
  (globalThis as { __tplNightLights?: number }).__tplNightLights = Math.round(data.length / 2);
  if (data.length === 0) {
    setNightDeckLayers([]);
    return;
  }
  setNightDeckLayers([
    new ScatterplotLayer<Seated>({
      id: 'tpl-night-points',
      data,
      pickable: false,
      stroked: false,
      radiusUnits: 'pixels',
      radiusMinPixels: 0.8,
      getPosition: (d) => d.position,
      getFillColor: (d) => d.color,
      getRadius: (d) => d.radius,
      parameters: {
        depthCompare: 'less-equal',
        depthWriteEnabled: false,
        blend: true,
        blendColorOperation: 'add',
        blendColorSrcFactor: 'src-alpha',
        blendColorDstFactor: 'one',
        blendAlphaOperation: 'add',
        blendAlphaSrcFactor: 'one',
        blendAlphaDstFactor: 'one',
      },
    }),
  ]);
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

async function rebuild(map: Map): Promise<void> {
  const token = ++generation;
  if (!wasOn) return;
  const zoom = map.getZoom();
  const { field, box } = lampView(map);
  const digest = `${zoom.toFixed(1)}|${map.getPitch().toFixed(0)}|${field.outerM.toFixed(0)}|${box.west.toFixed(2)}|${box.south.toFixed(2)}`;
  ingest(map, zoom);
  const loaded = loadedRoadTiles(map);
  await loadHorizonRoads(map, box, zoom, loaded);
  if (token !== generation || !wasOn) return;
  const ready = `${digest}|${featurePoints.size}|${loaded.size}`;
  if (ready === settledDigest && !needsSeat) return;
  const radiance = await radianceFor(box);
  if (token !== generation || !wasOn) return;
  const points = visiblePoints(zoom, box, field, loaded, radiance);
  if (token !== generation || !wasOn) return;
  const seated = seat(map, points, field);
  paintHorizon(map, box, field, 1);
  if (token !== generation || !wasOn) return;
  publish(seated.out);
  const missing = points.length === 0 || seated.missed > Math.max(8, points.length * 0.45);
  if (!missing) {
    seatTries = 0;
    needsSeat = false;
    settledDigest = ready;
    return;
  }
  seatTries += 1;
  needsSeat = seatTries < 6;
  settledDigest = '';
}

/** Rebuild on idle. A pan keeps the previous points until the camera settles. */
export function syncNightPoints(map: Map, night: number, cityLights: boolean): void {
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
      (globalThis as { __tplNightLights?: number }).__tplNightLights = 0;
      setNightDeckLayers([]);
      syncHorizonMarble(map, null);
    }
    return;
  }
  hookTileLoads(map);
  const first = !wasOn;
  wasOn = true;
  needsSeat = true;
  settledDigest = '';
  seatTries = 0;
  scheduleRebuild(map, first ? 0 : 180);
}
