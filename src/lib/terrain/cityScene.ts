import { PathLayer, PolygonLayer } from '@deck.gl/layers';
import type { FeatureCollection, LineString } from 'geojson';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { pointInRing, seatFootprint, seatOnTerrain, type LngLat } from '../seating';
import { setCityDeckLayers } from './cityBridge';
import {
  BUILDING_FACADE_TEXTURE,
  MASS_MIN_ZOOM,
  SIDEWALK_MIN_ZOOM,
  SIDEWALK_WIDTH_M,
  STREET_CLASSES,
  STREET_MIN_ZOOM,
  asphaltColor,
  asphaltEdgeColor,
  concreteColor,
  curbOffsetMeters,
  edgeColor,
  meterWidthExpression,
  offsetPolyline,
  pointNearPath,
  roadWidthMeters,
  roofColor,
  wallBands,
} from './cityStyle';
import { sampleSeatingTerrain } from './drawnElevation';

const STOCK_ROADS = [
  'highway_minor',
  'highway_major_casing',
  'highway_major_inner',
  'highway_major_subtle',
  'highway_motorway_casing',
  'highway_motorway_inner',
  'highway_motorway_subtle',
];
const STOCK_PATHS = ['highway_path'];
const CURB_SOURCE = 'tpl-curbs';
const BUILDING_FILL = 'building';

interface Slice {
  ring: [number, number, number][];
  height: number;
  color: [number, number, number, number];
}

interface Roof {
  ring: [number, number, number][];
  color: [number, number, number, number];
  edge: [number, number, number, number];
}

type Edge = [number, number, number][];

const stockVisibility = new Map<string, 'visible' | 'none'>();
let sceneOn = false;
let buildingsOn = true;
let nightT = 0;
let timer = 0;
let latUsed = 999;
let fillOpacity: unknown;
let massStamp = '';

function meters(aLng: number, aLat: number, bLng: number, bLat: number): number {
  const lat = ((aLat + bLat) / 2) * Math.PI / 180;
  const dx = (bLng - aLng) * 111320 * Math.cos(lat);
  const dy = (bLat - aLat) * 110540;
  return Math.hypot(dx, dy);
}

function labelAnchor(map: MapLibreMap): string | undefined {
  const layers = map.getStyle()?.layers ?? [];
  for (const id of ['highway_name_other', 'highway_name_motorway', 'place_suburb', 'place_city']) {
    if (layers.some((layer) => layer.id === id)) return id;
  }
  return layers.find((layer) => layer.type === 'symbol' && (layer.id.includes('name') || layer.id.startsWith('place_')))?.id;
}

function rememberStock(map: MapLibreMap, id: string): void {
  if (stockVisibility.has(id) || !map.getLayer(id)) return;
  try {
    const value = map.getLayoutProperty(id, 'visibility');
    stockVisibility.set(id, value === 'none' ? 'none' : 'visible');
  } catch {
    stockVisibility.set(id, 'visible');
  }
}

function suppressStock(map: MapLibreMap, zoom: number): void {
  for (const id of STOCK_ROADS) {
    rememberStock(map, id);
    if (!map.getLayer(id)) continue;
    try { map.setLayoutProperty(id, 'visibility', zoom >= STREET_MIN_ZOOM ? 'none' : stockVisibility.get(id) ?? 'visible'); }
    catch { /* layer gone */ }
  }
  for (const id of STOCK_PATHS) {
    rememberStock(map, id);
    if (!map.getLayer(id)) continue;
    try { map.setLayoutProperty(id, 'visibility', zoom >= SIDEWALK_MIN_ZOOM ? 'none' : stockVisibility.get(id) ?? 'visible'); }
    catch { /* layer gone */ }
  }
}

function restoreStock(map: MapLibreMap): void {
  for (const [id, visibility] of stockVisibility) {
    if (!map.getLayer(id)) continue;
    try { map.setLayoutProperty(id, 'visibility', visibility); } catch { /* layer gone */ }
  }
}

function paintStreets(map: MapLibreMap, night: number, lat: number): void {
  const edge = asphaltEdgeColor(night);
  const fill = asphaltColor(night);
  const walk = concreteColor(night);
  for (const group of STREET_CLASSES) {
    const edgeId = `tpl-street-edge-${group.id}`;
    const fillId = `tpl-street-fill-${group.id}`;
    if (map.getLayer(edgeId)) {
      try { map.setPaintProperty(edgeId, 'line-color', edge); } catch { /* optional */ }
      try { map.setPaintProperty(edgeId, 'line-width', meterWidthExpression(group.widthM + 1.5, lat) as never); } catch { /* optional */ }
    }
    if (map.getLayer(fillId)) {
      try { map.setPaintProperty(fillId, 'line-color', fill); } catch { /* optional */ }
      try { map.setPaintProperty(fillId, 'line-width', meterWidthExpression(group.widthM, lat) as never); } catch { /* optional */ }
    }
  }
  if (map.getLayer('tpl-sidewalk')) {
    try {
      map.setPaintProperty('tpl-sidewalk', 'line-color', walk);
      map.setPaintProperty('tpl-sidewalk', 'line-width', meterWidthExpression(SIDEWALK_WIDTH_M, lat) as never);
    } catch { /* optional */ }
  }
  if (map.getLayer(CURB_SOURCE)) {
    try {
      map.setPaintProperty(CURB_SOURCE, 'line-color', walk);
      map.setPaintProperty(CURB_SOURCE, 'line-width', meterWidthExpression(SIDEWALK_WIDTH_M, lat) as never);
    } catch { /* optional */ }
  }
  latUsed = lat;
}

function ensureLine(
  map: MapLibreMap,
  id: string,
  filter: unknown,
  color: string,
  width: unknown,
  minzoom: number,
  before: string | undefined,
  source: string,
  sourceLayer?: string,
): void {
  if (map.getLayer(id)) return;
  map.addLayer({
    id,
    type: 'line',
    source,
    ...(sourceLayer ? { 'source-layer': sourceLayer } : {}),
    minzoom,
    filter: filter as never,
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': color,
      'line-width': width as never,
      'line-opacity': 0.96,
    },
  }, before);
}

function ensureStreets(map: MapLibreMap, night: number, lat: number): void {
  if (!map.getSource('openmaptiles')) return;
  const before = labelAnchor(map);
  const edge = asphaltEdgeColor(night);
  const fill = asphaltColor(night);
  for (const group of [...STREET_CLASSES].reverse()) {
    const filter = ['match', ['get', 'class'], group.classes, true, false];
    ensureLine(map, `tpl-street-edge-${group.id}`, filter, edge, meterWidthExpression(group.widthM + 1.5, lat), STREET_MIN_ZOOM, before, 'openmaptiles', 'transportation');
    ensureLine(map, `tpl-street-fill-${group.id}`, filter, fill, meterWidthExpression(group.widthM, lat), STREET_MIN_ZOOM, before, 'openmaptiles', 'transportation');
  }
  const walkFilter = ['all',
    ['==', ['get', 'class'], 'path'],
    ['match', ['get', 'subclass'], ['footway', 'sidewalk', 'pedestrian'], true, false],
  ];
  ensureLine(map, 'tpl-sidewalk', walkFilter, concreteColor(night), meterWidthExpression(SIDEWALK_WIDTH_M, lat), SIDEWALK_MIN_ZOOM, before, 'openmaptiles', 'transportation');
  if (!map.getSource(CURB_SOURCE)) {
    map.addSource(CURB_SOURCE, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  }
  ensureLine(map, CURB_SOURCE, ['==', ['geometry-type'], 'LineString'], concreteColor(night), meterWidthExpression(SIDEWALK_WIDTH_M, lat), SIDEWALK_MIN_ZOOM, before, CURB_SOURCE);
  latUsed = lat;
}

function hideFlatFootprints(map: MapLibreMap, hide: boolean): void {
  if (!map.getLayer(BUILDING_FILL)) return;
  if (fillOpacity === undefined) {
    try { fillOpacity = map.getPaintProperty(BUILDING_FILL, 'fill-opacity'); } catch { fillOpacity = 1; }
  }
  try {
    map.setPaintProperty(BUILDING_FILL, 'fill-opacity', hide ? 0 : fillOpacity as never);
  } catch { /* the fill is optional */ }
}

interface SrcFeature {
  geometry?: { type: string; coordinates: unknown };
  properties?: Record<string, unknown> | null;
}

function query(map: MapLibreMap, sourceLayer: string, filter?: unknown[]): SrcFeature[] {
  if (!map.getSource('openmaptiles')) return [];
  try {
    return map.querySourceFeatures('openmaptiles', {
      sourceLayer,
      filter: filter as never,
    }) as SrcFeature[];
  } catch {
    return [];
  }
}

function asLines(geometry: SrcFeature['geometry']): [number, number][][] {
  if (!geometry) return [];
  if (geometry.type === 'LineString') return [geometry.coordinates as [number, number][]];
  if (geometry.type === 'MultiLineString') return geometry.coordinates as [number, number][][];
  return [];
}

function asRings(geometry: SrcFeature['geometry']): [number, number][][] {
  if (!geometry) return [];
  if (geometry.type === 'Polygon') {
    const ring = (geometry.coordinates as number[][][])[0];
    return ring && ring.length >= 4 ? [ring as [number, number][]] : [];
  }
  if (geometry.type === 'MultiPolygon') {
    return (geometry.coordinates as number[][][][])
      .map((poly) => poly[0] as [number, number][])
      .filter((ring) => ring && ring.length >= 4);
  }
  return [];
}

function centroid(ring: [number, number][]): [number, number] {
  let x = 0;
  let y = 0;
  const n = ring.length > 1 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1]
    ? ring.length - 1
    : ring.length;
  for (let i = 0; i < n; i++) {
    x += ring[i][0];
    y += ring[i][1];
  }
  return [x / n, y / n];
}

function massRadius(zoom: number): number {
  return Math.min(2200, Math.max(180, 14000 / 2 ** (zoom - 14)));
}

/** Modeled plants already have their own meshes. Skip the generic mass on top of them. */
function coveredByPlant(map: MapLibreMap, lng: number, lat: number): boolean {
  let features: SrcFeature[] = [];
  try {
    features = map.querySourceFeatures('tpl-grid3d-plant-foot') as SrcFeature[];
  } catch {
    return false;
  }
  for (const feature of features) {
    for (const ring of asRings(feature.geometry)) {
      if (pointInRing(lng, lat, ring as LngLat[])) return true;
      for (const p of ring) {
        if (meters(lng, lat, p[0], p[1]) < 55) return true;
      }
    }
  }
  return false;
}

function heightOf(props: Record<string, unknown> | null | undefined): { lift: number; height: number } {
  const top = Number(props?.render_height);
  const base = Number(props?.render_min_height);
  const lift = Number.isFinite(base) && base > 0 ? base : 0;
  const crown = Number.isFinite(top) && top > lift + 1 ? top : lift + 6;
  return { lift, height: Math.max(2.4, crown - lift) };
}

function buildCurbs(map: MapLibreMap): FeatureCollection<LineString> {
  const empty: FeatureCollection<LineString> = { type: 'FeatureCollection', features: [] };
  if (map.getZoom() < SIDEWALK_MIN_ZOOM) return empty;
  const paths = query(map, 'transportation', ['==', ['get', 'class'], 'path']).flatMap((feature) => asLines(feature.geometry));
  const features: FeatureCollection<LineString>['features'] = [];
  const roads = query(map, 'transportation', ['match', ['get', 'class'], ['residential', 'living_street', 'minor'], true, false]);
  for (const feature of roads) {
    const width = roadWidthMeters(String(feature.properties?.class ?? '')) ?? 9;
    const offset = curbOffsetMeters(width);
    for (const line of asLines(feature.geometry)) {
      if (line.length < 2) continue;
      const mid = line[Math.floor(line.length / 2)];
      if (pointNearPath(mid[0], mid[1], paths, 14, meters)) continue;
      for (const side of [offset, -offset]) {
        const shifted = offsetPolyline(line, side);
        features.push({
          type: 'Feature',
          properties: {},
          geometry: { type: 'LineString', coordinates: shifted },
        });
        if (features.length > 4000) return { type: 'FeatureCollection', features };
      }
    }
  }
  return { type: 'FeatureCollection', features };
}

function publishMasses(map: MapLibreMap, night: number): void {
  if (!sceneOn || !buildingsOn || map.getZoom() < MASS_MIN_ZOOM || BUILDING_FACADE_TEXTURE) {
    if (massStamp !== 'off') setCityDeckLayers([]);
    massStamp = 'off';
    hideFlatFootprints(map, false);
    return;
  }
  const center = map.getCenter();
  const viewKey = `${center.lng.toFixed(3)}|${center.lat.toFixed(3)}|${map.getZoom().toFixed(1)}|${night.toFixed(2)}|${map.getTerrain()?.exaggeration?.toFixed(2) ?? '1'}`;
  if (viewKey === massStamp) return;
  const radius = massRadius(map.getZoom());
  const terrain = (lng: number, lat: number) => sampleSeatingTerrain(map, lng, lat);
  const roadPts: [number, number][] = [];
  for (const feature of query(map, 'transportation', ['match', ['get', 'class'], ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'residential', 'living_street', 'minor', 'service'], true, false])) {
    for (const line of asLines(feature.geometry)) {
      for (let i = 0; i < line.length; i += 2) roadPts.push(line[i]);
      if (roadPts.length > 5000) break;
    }
  }
  const cell = 0.00045;
  const grid = new Map<string, [number, number][]>();
  for (const p of roadPts) {
    const key = `${Math.floor(p[0] / cell)}:${Math.floor(p[1] / cell)}`;
    const list = grid.get(key);
    if (list) list.push(p);
    else grid.set(key, [p]);
  }
  const spillAt = (lng: number, lat: number): number => {
    if (!roadPts.length || night < 0.35) return 0;
    let best = 80;
    const cx = Math.floor(lng / cell);
    const cy = Math.floor(lat / cell);
    for (let dx = -2; dx <= 2; dx++) {
      for (let dy = -2; dy <= 2; dy++) {
        const bucket = grid.get(`${cx + dx}:${cy + dy}`);
        if (!bucket) continue;
        for (const p of bucket) {
          const d = meters(lng, lat, p[0], p[1]);
          if (d < best) best = d;
        }
      }
    }
    if (best <= 10) return 1;
    if (best >= 48) return 0;
    const t = (best - 10) / 38;
    return 1 - t * t;
  };

  const candidates: { ring: LngLat[]; center: [number, number]; dist: number; props: Record<string, unknown> | null | undefined }[] = [];
  for (const feature of query(map, 'building')) {
    for (const ring of asRings(feature.geometry)) {
      const c = centroid(ring);
      const dist = meters(center.lng, center.lat, c[0], c[1]);
      if (dist > radius) continue;
      if (coveredByPlant(map, c[0], c[1])) continue;
      candidates.push({ ring: ring as LngLat[], center: c, dist, props: feature.properties });
    }
  }
  candidates.sort((a, b) => a.dist - b.dist);
  const slices: Slice[] = [];
  const roofs: Roof[] = [];
  const edges: Edge[] = [];
  const edge = edgeColor(night);
  for (const item of candidates.slice(0, 650)) {
    const graded = seatFootprint(item.ring, terrain);
    const point = graded ? graded.padElev : seatOnTerrain(item.center[0], item.center[1], terrain);
    if (point == null) continue;
    const { lift, height } = heightOf(item.props);
    const base = point + lift;
    const spill = spillAt(item.center[0], item.center[1]);
    const open = item.ring.length > 1 && item.ring[0][0] === item.ring[item.ring.length - 1][0] && item.ring[0][1] === item.ring[item.ring.length - 1][1]
      ? item.ring.slice(0, -1)
      : item.ring;
    const verts = open.length > 48 ? open.filter((_, i) => i % Math.ceil(open.length / 48) === 0) : open;
    if (verts.length < 3) continue;
    for (const band of wallBands(height, night, spill)) {
      slices.push({
        ring: verts.map(([lng, lat]) => [lng, lat, base + band.fromM]),
        height: band.heightM + 0.08,
        color: band.color,
      });
    }
    const roofZ = base + height;
    const roofRing = verts.map(([lng, lat]) => [lng, lat, roofZ] as [number, number, number]);
    roofRing.push(roofRing[0]);
    roofs.push({ ring: roofRing, color: roofColor(night), edge });
    for (let i = 0; i < verts.length; i++) {
      const a = verts[i];
      const b = verts[(i + 1) % verts.length];
      edges.push([[a[0], a[1], base], [b[0], b[1], base]]);
      edges.push([[a[0], a[1], base], [a[0], a[1], roofZ]]);
    }
    edges.push(roofRing);
  }
  hideFlatFootprints(map, slices.length > 0);
  if (!slices.length) {
    setCityDeckLayers([]);
    massStamp = '';
    return;
  }
  massStamp = viewKey;
  setCityDeckLayers([
    new PolygonLayer<Slice>({
      id: 'tpl-building-mass',
      data: slices,
      extruded: true,
      filled: true,
      stroked: false,
      wireframe: false,
      pickable: false,
      material: {
        ambient: 0.64,
        diffuse: 0.52,
        shininess: 28,
        specularColor: [210, 216, 224],
      },
      getPolygon: (row) => row.ring,
      getElevation: (row) => row.height,
      getFillColor: (row) => row.color,
    }),
    new PolygonLayer<Roof>({
      id: 'tpl-building-roof',
      data: roofs,
      extruded: false,
      filled: true,
      stroked: true,
      pickable: false,
      getPolygon: (row) => row.ring,
      getFillColor: (row) => row.color,
      getLineColor: (row) => row.edge,
      getLineWidth: 1.25,
      lineWidthUnits: 'pixels',
      lineWidthMinPixels: 1,
    }),
    new PathLayer<Edge>({
      id: 'tpl-building-edge',
      data: edges,
      pickable: false,
      getPath: (row) => row,
      getColor: edge,
      getWidth: 1.15,
      widthUnits: 'pixels',
      widthMinPixels: 1,
    }),
  ]);
}

function refresh(map: MapLibreMap): void {
  if (!sceneOn || !map.getStyle()) return;
  try {
    const lat = map.getCenter().lat;
    ensureStreets(map, nightT, lat);
    suppressStock(map, map.getZoom());
    paintStreets(map, nightT, lat);
    const curbs = map.getSource(CURB_SOURCE) as { setData?: (data: FeatureCollection) => void } | undefined;
    curbs?.setData?.(buildCurbs(map));
    publishMasses(map, nightT);
  } catch (err) {
    console.warn('[city] scene update failed', err);
  }
}

function schedule(map: MapLibreMap, delay: number): void {
  if (timer) window.clearTimeout(timer);
  timer = window.setTimeout(() => {
    timer = 0;
    refresh(map);
  }, delay);
}

function hook(map: MapLibreMap): void {
  const host = map as MapLibreMap & { __tplCityHooked?: boolean };
  if (host.__tplCityHooked) return;
  host.__tplCityHooked = true;
  const later = () => { if (sceneOn) schedule(map, 160); };
  map.on('moveend', later);
  map.on('idle', later);
  map.on('zoom', () => { if (sceneOn) suppressStock(map, map.getZoom()); });
  map.on('sourcedata', (event) => {
    if (!sceneOn) return;
    const update = event as { sourceId?: string; sourceDataType?: string };
    if (update.sourceId !== 'openmaptiles' && update.sourceId !== 'tpl-grid3d-plant-foot') return;
    if (update.sourceId === 'tpl-grid3d-plant-foot') massStamp = '';
    if (update.sourceDataType && update.sourceDataType !== 'content') return;
    schedule(map, 180);
  });
}

/** Drape streets, sidewalks, and seated building masses. Safe to call on every lighting update. */
export function syncCityScene(map: MapLibreMap, night = nightT): void {
  sceneOn = true;
  nightT = Math.max(0, Math.min(1, night));
  if (!map.getStyle()) return;
  hook(map);
  const lat = map.getCenter().lat;
  try {
    ensureStreets(map, nightT, lat);
    suppressStock(map, map.getZoom());
    if (Math.abs(lat - latUsed) > 0.4) paintStreets(map, nightT, lat);
    else paintStreets(map, nightT, latUsed === 999 ? lat : latUsed);
  } catch (err) {
    console.warn('[city] streets skipped', err);
  }
  schedule(map, 40);
}

export function setCityBuildings(map: MapLibreMap, on: boolean): void {
  buildingsOn = on;
  if (!sceneOn) return;
  schedule(map, 0);
}

/** Remove the draped city and give the basemap roads back. */
export function clearCityScene(map: MapLibreMap): void {
  sceneOn = false;
  if (timer) window.clearTimeout(timer);
  timer = 0;
  massStamp = '';
  setCityDeckLayers([]);
  try { restoreStock(map); } catch { /* style already gone */ }
  try { hideFlatFootprints(map, false); } catch { /* optional */ }
  const ids = [
    CURB_SOURCE,
    'tpl-sidewalk',
    ...STREET_CLASSES.flatMap((group) => [`tpl-street-fill-${group.id}`, `tpl-street-edge-${group.id}`]),
  ];
  for (const id of ids) {
    try { if (map.getLayer(id)) map.removeLayer(id); } catch { /* already gone */ }
  }
  try { if (map.getSource(CURB_SOURCE)) map.removeSource(CURB_SOURCE); } catch { /* already gone */ }
  latUsed = 999;
}
