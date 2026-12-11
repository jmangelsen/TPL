import { ScatterplotLayer } from '@deck.gl/layers';
import type { Map } from 'maplibre-gl';
import { DC3D_CAMPUSES } from '../../data/dc3d/campuses';
import { setNightDeckLayers } from './nightBridge';
import {
  lightsPerTile,
  pointLightsOn,
  cityRadianceFromLuma,
  ringCentroid,
  roadKind,
  roadLights,
  siteLight,
  capByTile,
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
  | { kind: 'road'; cls: string; line: [number, number][] }
  | { kind: 'site'; site: 'plant' | 'substation' | 'campus' | 'industrial' | 'commercial' | 'building'; lng: number; lat: number };

interface LumaTile {
  width: number;
  height: number;
  unit: Float32Array;
}

const GIBS =
  'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_Black_Marble/default/GoogleMapsCompatible_Level8/8';

const featurePoints = new globalThis.Map<string, Cached>();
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
    if (item.kind === 'site' && item.site === 'building') {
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
      remember(featureKey(`road:${cls}`, line), { kind: 'road', cls, line });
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

function viewDisk(map: Map): LineBounds {
  const center = map.getCenter();
  const zoom = map.getZoom();
  const radiusM = Math.min(8_000, Math.max(700, 26_000 / 2 ** Math.max(0, zoom - 10)));
  const lat = center.lat * Math.PI / 180;
  const dLng = radiusM / (111320 * Math.max(0.2, Math.cos(lat)));
  const dLat = radiusM / 110540;
  return {
    west: center.lng - dLng,
    east: center.lng + dLng,
    south: center.lat - dLat,
    north: center.lat + dLat,
  };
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
    for (let i = 0, p = 0; i < image.data.length; i += 4, p++) {
      const luma = 0.2126 * image.data[i] + 0.7152 * image.data[i + 1] + 0.0722 * image.data[i + 2];
      unit[p] = cityRadianceFromLuma(luma);
    }
    const tile = { width: canvas.width, height: canvas.height, unit };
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

function visiblePoints(zoom: number, box: LineBounds, radiance: (lng: number, lat: number) => number): NightPoint[] {
  const gathered: NightPoint[] = [];
  for (const item of featurePoints.values()) {
    if (item.kind === 'road') {
      gathered.push(...roadLights(item.cls, item.line, zoom, 0, radiance, box));
      continue;
    }
    if (item.lng < box.west || item.lng > box.east || item.lat < box.south || item.lat > box.north) continue;
    const light = siteLight(item.site, item.lng, item.lat, zoom, radiance);
    if (light) gathered.push(light);
  }
  return capByTile(gathered, lightsPerTile(zoom));
}

function seat(map: Map, points: NightPoint[]): { out: Seated[]; missed: number } {
  const out: Seated[] = [];
  let missed = 0;
  for (const point of points) {
    const qx = Math.round(point.lng / 0.00045) * 0.00045;
    const qy = Math.round(point.lat / 0.00045) * 0.00045;
    const key = `${qx.toFixed(5)}|${qy.toFixed(5)}`;
    let z = elevations.get(key);
    if (z == null) {
      let sampled: number | null = null;
      try { sampled = map.queryTerrainElevation([qx, qy]); } catch { sampled = null; }
      if (sampled == null) {
        missed += 1;
        continue;
      }
      z = sampled;
      if (elevations.size > 20000) elevations.clear();
      elevations.set(key, z);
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
  const box = viewDisk(map);
  const digest = `${zoom.toFixed(1)}|${box.west.toFixed(2)}|${box.south.toFixed(2)}`;
  ingest(map, zoom);
  const ready = `${digest}|${featurePoints.size}`;
  if (ready === settledDigest && !needsSeat) return;
  const radiance = await radianceFor(box);
  if (token !== generation || !wasOn) return;
  const points = visiblePoints(zoom, box, radiance);
  if (token !== generation || !wasOn) return;
  const seated = seat(map, points);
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
