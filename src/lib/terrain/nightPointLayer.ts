import { ScatterplotLayer } from '@deck.gl/layers';
import type { Map } from 'maplibre-gl';
import { DC3D_CAMPUSES } from '../../data/dc3d/campuses';
import { setNightDeckLayers } from './nightBridge';
import {
  buildingLight,
  capByTile,
  pointLightsOn,
  ringCentroid,
  roadKind,
  roadLights,
  siteLight,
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
  | { kind: 'point'; point: NightPoint };

const featurePoints = new globalThis.Map<string, Cached>();
const elevations = new globalThis.Map<string, number>();
let timer = 0;
let wasOn = false;
let stamp = '';
let retries = 0;

function featureKey(kind: string, coords: number[][]): string {
  const a = coords[0] ?? [0, 0];
  const b = coords[coords.length - 1] ?? a;
  return `${kind}|${a[0].toFixed(4)}|${a[1].toFixed(4)}|${b[0].toFixed(4)}|${coords.length}`;
}

function remember(key: string, value: Cached): void {
  if (featurePoints.has(key)) return;
  featurePoints.set(key, value);
  if (featurePoints.size > 6000) {
    const oldest = featurePoints.keys().next().value;
    if (oldest) featurePoints.delete(oldest);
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
  const classes = ['motorway', 'trunk', 'primary'];
  if (zoom >= 11) classes.push('secondary');
  if (zoom >= 12) classes.push('tertiary');
  if (zoom >= 13.5) classes.push('residential', 'living_street');
  if (zoom >= 14.5) classes.push('service');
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
      const light = buildingLight(center[0], center[1], false);
      if (light) remember(featureKey('building', [center]), { kind: 'point', point: light });
    }
  }
  if (zoom >= 10) {
    for (const feature of query(map, 'openmaptiles', 'landuse', ['==', ['get', 'class'], 'industrial'])) {
      const center = centroidOf(feature.geometry);
      if (!center) continue;
      const light = buildingLight(center[0], center[1], true);
      if (light) remember(featureKey('industrial', [center]), { kind: 'point', point: light });
    }
    for (const feature of query(map, 'tpl-power-tiles', 'plants')) {
      const center = centroidOf(feature.geometry);
      if (!center) continue;
      remember(featureKey('plant', [center]), { kind: 'point', point: siteLight('plant', center[0], center[1]) });
    }
    for (const feature of query(map, 'tpl-power-tiles', 'substations')) {
      const center = centroidOf(feature.geometry);
      if (!center) continue;
      remember(featureKey('sub', [center]), { kind: 'point', point: siteLight('substation', center[0], center[1]) });
    }
  }
  for (const campus of DC3D_CAMPUSES) {
    remember(`campus|${campus.id}`, { kind: 'point', point: siteLight('campus', campus.lon, campus.lat) });
  }
}

function viewDisk(map: Map): { west: number; east: number; south: number; north: number } {
  const center = map.getCenter();
  const zoom = map.getZoom();
  const radiusM = Math.min(45_000, Math.max(1_200, 90_000 / 2 ** Math.max(0, zoom - 9)));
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

function visiblePoints(map: Map): NightPoint[] {
  const box = viewDisk(map);
  const zoom = map.getZoom();
  const lat = map.getCenter().lat;
  const gathered: NightPoint[] = [];
  for (const item of featurePoints.values()) {
    const points = item.kind === 'road' ? roadLights(item.cls, item.line, zoom, lat) : [item.point];
    for (const point of points) {
      if (point.minZoom > zoom) continue;
      if (point.lng < box.west || point.lng > box.east || point.lat < box.south || point.lat > box.north) continue;
      gathered.push(point);
    }
  }
  return capByTile(gathered);
}

function seat(map: Map, points: NightPoint[]): { out: Seated[]; missed: number } {
  const out: Seated[] = [];
  let missed = 0;
  for (const point of points) {
    const key = `${point.lng.toFixed(4)}|${point.lat.toFixed(4)}`;
    let z = elevations.get(key);
    if (z == null) {
      let sampled: number | null = null;
      try { sampled = map.queryTerrainElevation([point.lng, point.lat]); } catch { sampled = null; }
      if (sampled == null) {
        missed += 1;
        continue;
      }
      z = sampled;
      if (elevations.size > 8000) elevations.clear();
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
      radiusMinPixels: 1,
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

function rebuild(map: Map): void {
  const zoom = map.getZoom();
  ingest(map, zoom);
  const points = visiblePoints(map);
  const seated = seat(map, points);
  publish(seated.out);
  const thin = points.length === 0 || seated.missed > Math.max(8, points.length * 0.45);
  if (thin && retries < 8) {
    retries += 1;
    timer = window.setTimeout(() => {
      timer = 0;
      rebuild(map);
    }, 450);
    return;
  }
  retries = 0;
}

/** Rebuild on idle. A pan keeps the previous points until the camera settles. */
export function syncNightPoints(map: Map, night: number, cityLights: boolean): void {
  const zoom = map.getZoom();
  const on = pointLightsOn(zoom, night, cityLights);
  if (!on) {
    if (timer) window.clearTimeout(timer);
    timer = 0;
    if (wasOn) {
      wasOn = false;
      stamp = '';
      setNightDeckLayers([]);
    }
    return;
  }
  const first = !wasOn;
  wasOn = true;
  retries = 0;
  if (timer) window.clearTimeout(timer);
  if (first) {
    timer = 0;
    rebuild(map);
    return;
  }
  timer = window.setTimeout(() => {
    timer = 0;
    rebuild(map);
  }, 180);
}
