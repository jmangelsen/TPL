import type { Layer } from '@deck.gl/core';
import { PathLayer, PolygonLayer, TextLayer } from '@deck.gl/layers';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { isCameraMoving, setCameraMoving } from '../map/cameraMotion';
import { liftRoadNames, styleRoadNameLayer } from '../gridTheme';
import { primaryName } from '../map/labels';
import { perfMark } from '../map/perf';
import { syncPlaceLayers } from '../places/localExtract';
import { centerInLongmont, ensureLongmontLots, longmontLotContains, longmontPavementLayers, whenRoadSurfaceReady } from '../places/roadSurface';
import { pointInRing, seatFootprint, seatOnTerrain, type LngLat } from '../seating';
import { glowRgba, shadeAmbient } from '../map/visualFilters';
import { BUILDING_VOLUME_ID, setBuildingVolumeVisible, syncBuildingVolume } from './buildingVolume';
import { getCityDeckLayers, setCityDeckLayers } from './cityBridge';
import {
  BUILDING_FACADE_TEXTURE,
  MASS_MIN_ZOOM,
  SIDEWALK_MIN_ZOOM,
  SIDEWALK_WIDTH_M,
  STREET_CLASSES,
  STREET_MIN_ZOOM,
  laneCount,
  roadCasingColor,
  concreteColor,
  curbOffsetMeters,
  buildingMaterial,
  farBuildingColor,
  farBuildingMaterial,
  farRoofColor,
  edgeColor,
  ribbonWidthM,
  ribbonWidthScale,
  roadMinPixels,
  roofColor,
  settledRoadNight,
  streetColor,
  visibleMassRadiusM,
  wallBands,
} from './cityStyle';
import { chooseNear, uniqueBuildings } from './buildingDraw';
import { boundsContain, BUILDING_TILE_ZOOM, cachedFootprints, ensureBuildingTiles, hasBuildingTile } from './buildingTiles';
import { simplifyFootprint } from './footprint';
import { cssLabelSize, projectLabel, streetLabelPoints, type StreetView } from './streetLabels';
import { buildSkyline, clearPeakLayer, currentHorizon, horizonRevision, requestHorizon, syncPeakLayer } from './horizon';
import { syncRangeRelief } from './rangeRelief';
import { fullyInside, labelBox, reservedLabels, symbolAnchor, symbolText, type ScreenBox } from '../map/labelCollision';
import { subscribeXray, xrayBuildingColor } from '../map/xray';
import { sampleDrawnTerrain, sampleSeatingTerrain, subscribeTerrainRevision, terrainRevision, watchTerrainLoads } from './drawnElevation';
import { reloadGradedTerrain, setTerrainCorridorGroup, type TerrainCorridor } from './gradeDem';
import { horizonRoadLines, reseatLamps } from './nightPointLayer';
import { subscribeCityRefresh } from './cityRefresh';
import {
  ROAD_LIFT_M,
  bridgeDeck,
  filletLine,
  overlapEnds,
  edgeSeats,
  coveredRoadRuns,
  densifyProfile,
  maxGradeForClass,
  offsetProfile,
  raiseProfileToTerrain,
  ribbonQuads,
  ROAD_SAMPLE_M,
  smoothRoadProfile,
  type EdgeSeat,
  type ProfileSample,
} from './roadGrade';
import { setRoadEdgeSeats } from './roadSeat';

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
const PIXEL_STREETS = [
  'tpl-sidewalk',
  CURB_SOURCE,
  ...STREET_CLASSES.flatMap((group) => [`tpl-street-fill-${group.id}`, `tpl-street-edge-${group.id}`]),
];
const ROAD_CLASSES = STREET_CLASSES.flatMap((group) => group.classes);

interface Slice {
  ring: [number, number, number][];
  height: number;
  color: [number, number, number, number];
}

interface FarMass {
  key: string;
  ring: [number, number, number][];
  height: number;
}

interface StreetGlyph {
  position: [number, number, number];
  text: string;
  sizePx: number;
  opacity: number;
}

/** Keeps a mass off the terrain mesh so the two surfaces do not flicker. */
const BUILDING_CLEAR_M = 0.5;

let nearHold = new Set<string>();

interface Roof {
  ring: [number, number, number][];
  color: [number, number, number, number];
  edge: [number, number, number, number];
}

type Edge = [number, number, number][];

const stockVisibility = new Map<string, 'visible' | 'none'>();
let sceneOn = false;
let buildingsOn = true;
let roadsOn = true;
let labelsOn = true;
const filterListeners = new Set<() => void>();
let filterSnapshot = { roads: true, labels: true, buildings: true };

export function cityFilters(): { roads: boolean; labels: boolean; buildings: boolean } {
  return filterSnapshot;
}

export function subscribeCityFilters(fn: () => void): () => void {
  filterListeners.add(fn);
  return () => { filterListeners.delete(fn); };
}

function notifyFilters(): void {
  filterSnapshot = { roads: roadsOn, labels: labelsOn, buildings: buildingsOn };
  for (const fn of filterListeners) fn();
}
let nightT = 0;
/** Full night has settled. A later pass with the day factor must not repaint the ribbons. */
let fullNight = false;
let timer = 0;
let fillOpacity: unknown;
let massStamp = '';
let farJob = 0;
let farBusy = false;
let farAgain = false;
let shownFar: FarMass[] = [];
let farMesh = new Map<string, FarMass>();
let farEpoch = '';
let stockHidden: boolean | null = null;
let corridorRev = -1;
let reloadBudget = 0;
let reloadKey = '';
let pendingResample = false;
let waitingForDem = false;
let emptyTries = 0;
let roadWaitTries = 0;
let tileTries = 0;
let seatStamp = '';
let cameraStamp = '';
let reseatTimer = 0;
let roadReseatOnly = false;

function meters(aLng: number, aLat: number, bLng: number, bLat: number): number {
  const lat = ((aLat + bLat) / 2) * Math.PI / 180;
  const dx = (bLng - aLng) * 111320 * Math.cos(lat);
  const dy = (bLat - aLat) * 110540;
  return Math.hypot(dx, dy);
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

let trailsLive = false;

function suppressStock(map: MapLibreMap, zoom: number, hold = false): void {
  const streetIds = new Set([...STOCK_ROADS, ...stockStreetIds(map)]);
  const hideStreets = zoom >= STREET_MIN_ZOOM && !hold;
  for (const id of streetIds) {
    rememberStock(map, id);
    if (!map.getLayer(id)) continue;
    try { map.setLayoutProperty(id, 'visibility', hideStreets ? 'none' : stockVisibility.get(id) ?? 'visible'); }
    catch { /* layer gone */ }
  }
  for (const id of STOCK_PATHS) {
    rememberStock(map, id);
    if (!map.getLayer(id)) continue;
    try { map.setLayoutProperty(id, 'visibility', (trailsLive || zoom >= SIDEWALK_MIN_ZOOM) && !hold ? 'none' : stockVisibility.get(id) ?? 'visible'); }
    catch { /* layer gone */ }
  }
}

function restoreStock(map: MapLibreMap): void {
  for (const [id, visibility] of stockVisibility) {
    if (!map.getLayer(id)) continue;
    try { map.setLayoutProperty(id, 'visibility', visibility); } catch { /* layer gone */ }
  }
}

function dropPixelStreets(map: MapLibreMap): void {
  for (const id of PIXEL_STREETS) {
    try { if (map.getLayer(id)) map.removeLayer(id); } catch { /* already gone */ }
  }
}

function meshExaggeration(map: MapLibreMap): number {
  const ex = map.getTerrain()?.exaggeration;
  return ex != null && ex > 0.05 ? ex : 1;
}

function roadRadius(zoom: number): number {
  return Math.min(8000, Math.max(500, 12000 / 2 ** (zoom - 13)));
}

function stockStreetIds(map: MapLibreMap): string[] {
  const ids: string[] = [];
  for (const layer of map.getStyle()?.layers ?? []) {
    if (layer.type !== 'line') continue;
    const sourceLayer = (layer as { 'source-layer'?: string })['source-layer'];
    if (sourceLayer === 'transportation' && !layer.id.startsWith('tpl-')) ids.push(layer.id);
  }
  return ids;
}

let roadNamesHeld = false;

function legibleRoadNames(map: MapLibreMap): void {
  if (roadNamesHeld) {
    stockRoadNames(map, false);
    return;
  }
  for (const layer of map.getStyle()?.layers ?? []) {
    if (layer.type !== 'symbol') continue;
    const sourceLayer = (layer as { 'source-layer'?: string })['source-layer'];
    if (sourceLayer !== 'transportation_name' && !layer.id.startsWith('highway_name') && !layer.id.startsWith('road_name')) continue;
    styleRoadNameLayer(map, layer.id);
  }
  liftRoadNames(map);
}

function stockRoadNames(map: MapLibreMap, visible: boolean): void {
  roadNamesHeld = !visible;
  for (const layer of map.getStyle()?.layers ?? []) {
    if (layer.type !== 'symbol' || layer.id.startsWith('tpl-')) continue;
    const sourceLayer = (layer as { 'source-layer'?: string })['source-layer'];
    if (sourceLayer !== 'transportation_name' && !layer.id.startsWith('highway_name') && !layer.id.startsWith('road_name')) continue;
    try { map.setLayoutProperty(layer.id, 'visibility', visible ? 'visible' : 'none'); } catch { /* style settling */ }
  }
}

function hexRgba(hex: string): [number, number, number, number] {
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 255];
}

interface RoadStroke {
  path: [number, number, number][];
  width: number;
  color: [number, number, number, number];
  casing: [number, number, number, number];
  floor: number;
  quads: [number, number, number][][];
  curb: [number, number, number][][];
}

/** Roads do not write depth, so lamp glow and the night drape paint over them. */
const ROAD_PASS = {
  depthCompare: 'less-equal' as const,
  depthWriteEnabled: false,
};

/** Enough of the city to cover a pitched view. The old 360 cut streets off mid-block. */
const ROAD_CAP = 3200;

function roadFloorPx(cls: string): number {
  if (cls === 'motorway' || cls === 'trunk') return 3.6;
  if (cls === 'primary' || cls === 'secondary') return 2.6;
  return 1.9;
}

interface RoadGeometry {
  edges: RoadStroke[];
  fills: RoadStroke[];
  walks: RoadStroke[];
  marks: RoadStroke[];
  trails: RoadStroke[];
  corridors: TerrainCorridor[];
  seats: EdgeSeat[];
  missedDem: boolean;
}

function emptyRoads(): RoadGeometry {
  return { edges: [], fills: [], walks: [], marks: [], trails: [], corridors: [], seats: [], missedDem: false };
}

function wantsSidewalk(cls: string): boolean {
  return cls !== 'motorway' && cls !== 'trunk';
}

/** Same street drawn in either direction is one road. */
function roadKey(cls: string, line: [number, number][]): string {
  const start = line[0];
  const end = line[line.length - 1];
  const flip = start[0] > end[0] || (start[0] === end[0] && start[1] > end[1]);
  const oriented = flip ? line.slice().reverse() : line;
  const a = oriented[0];
  const b = oriented[oriented.length - 1];
  const mid = oriented[Math.floor(oriented.length / 2)];
  return `${cls}:${a[0].toFixed(5)}:${a[1].toFixed(5)}:${b[0].toFixed(5)}:${b[1].toFixed(5)}:${oriented.length}:${mid[0].toFixed(5)}:${mid[1].toFixed(5)}`;
}

function neighborhoodStreet(cls: string): boolean {
  return cls === 'residential' || cls === 'living_street' || cls === 'minor' || cls === 'unclassified' || cls === 'service' || cls === 'tertiary';
}

/** Parking aisles and driveways are mapped, and drawing each one paints a comb through the block. */
function parkingRibbon(service: string): boolean {
  return service === 'parking_aisle' || service === 'driveway';
}

function metersBetween(a: [number, number], b: [number, number]): number {
  const lat = ((a[1] + b[1]) / 2) * Math.PI / 180;
  return Math.hypot((a[0] - b[0]) * 111320 * Math.cos(lat), (a[1] - b[1]) * 110540);
}

function lineMeters(line: [number, number][]): number {
  let sum = 0;
  for (let i = 1; i < line.length; i++) sum += metersBetween(line[i - 1], line[i]);
  return sum;
}

const STREET_CELL = 0.00025;

function streetCell(lng: number, lat: number): string {
  return `${Math.floor(lng / STREET_CELL)}:${Math.floor(lat / STREET_CELL)}`;
}

/** Street samples in ~20 m cells, so a path check does not scan every street. */
function indexStreetSamples(streets: [number, number][][]): Map<string, [number, number][]> {
  const cells = new Map<string, [number, number][]>();
  for (const street of streets) {
    for (let i = 1; i < street.length; i++) {
      const a = street[i - 1];
      const b = street[i];
      const span = metersBetween(a, b);
      const steps = Math.max(1, Math.min(24, Math.ceil(span / 10)));
      for (let s = 0; s <= steps; s++) {
        const t = s / steps;
        const point: [number, number] = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
        const key = streetCell(point[0], point[1]);
        const list = cells.get(key);
        if (list) list.push(point);
        else cells.set(key, [point]);
      }
    }
  }
  return cells;
}

function nearIndexedStreet(sample: [number, number], cells: Map<string, [number, number][]>): boolean {
  const cx = Math.floor(sample[0] / STREET_CELL);
  const cy = Math.floor(sample[1] / STREET_CELL);
  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      const list = cells.get(`${cx + dx}:${cy + dy}`);
      if (!list) continue;
      for (const point of list) {
        if (metersBetween(sample, point) <= 14) return true;
      }
    }
  }
  return false;
}

/** A path that runs along a street is a second outline on the same pavement. */
function pathFollowsStreet(line: [number, number][], cells: Map<string, [number, number][]>): boolean {
  if (!cells.size || line.length < 2) return false;
  const mid = line[Math.floor(line.length / 2)];
  // A sidewalk sits beside the curb, often a little farther than the 9 m sample.
  if (nearIndexedStreet(mid, cells)) return true;
  const samples = [line[0], mid, line[line.length - 1]];
  let hits = 0;
  for (const sample of samples) {
    if (nearIndexedStreet(sample, cells)) hits += 1;
  }
  return hits >= 2;
}

function buildRoads(map: MapLibreMap, night: number, exaggeration: number, camLng: number, camLat: number): RoadGeometry {
  const out = emptyRoads();
  const zoom = map.getZoom();
  const radius = roadRadius(zoom);
  const bounds = map.getBounds();
  const west = bounds.getWest();
  const east = bounds.getEast();
  const south = bounds.getSouth();
  const north = bounds.getNorth();
  const inView = (line: [number, number][]) => {
    let minLng = Infinity;
    let maxLng = -Infinity;
    let minLat = Infinity;
    let maxLat = -Infinity;
    for (const [lng, lat] of line) {
      minLng = Math.min(minLng, lng);
      maxLng = Math.max(maxLng, lng);
      minLat = Math.min(minLat, lat);
      maxLat = Math.max(maxLat, lat);
    }
    return maxLng >= west && minLng <= east && maxLat >= south && minLat <= north;
  };
  const ex = exaggeration > 0.05 ? exaggeration : 1;
  const sampleTrue = (lng: number, lat: number): number | null => {
    const drawn = sampleSeatingTerrain(map, lng, lat);
    if (drawn == null || !Number.isFinite(drawn)) return null;
    return drawn / ex;
  };
  // The seating cache is about 20 m wide. A ribbon edge can sit on a higher
  // mesh sample inside that cell, so the lift reads the drawn mesh itself.
  const sampleMeshTrue = (lng: number, lat: number): number | null => {
    const drawn = sampleDrawnTerrain(map, lng, lat);
    if (drawn != null && Number.isFinite(drawn)) return drawn / ex;
    return sampleTrue(lng, lat);
  };
  const casingColor = hexRgba(roadCasingColor(night));
  const walkColor = hexRgba(concreteColor(night));
  if (centerInLongmont(camLng, camLat)) ensureLongmontLots();
  const seen = new Set<string>();
  const ranked: { dist: number; cls: string; line: [number, number][]; raw: [number, number][]; bridge: boolean; ramp: boolean; lanes: number | null; trail: boolean; curb: boolean }[] = [];
  let attempted = 0;
  let missed = 0;
  for (const feature of query(map, 'transportation', ['match', ['get', 'class'], ROAD_CLASSES, true, false])) {
    const cls = String(feature.properties?.class ?? '');
    if (ribbonWidthM(cls, zoom, ex) == null) continue;
    for (const line of asLines(feature.geometry)) {
      if (line.length < 2) continue;
      const mid = line[Math.floor(line.length / 2)];
      const end = line[line.length - 1];
      const dist = Math.min(
        meters(camLng, camLat, mid[0], mid[1]),
        meters(camLng, camLat, line[0][0], line[0][1]),
        meters(camLng, camLat, end[0], end[1]),
      );
      // In the view, not inside a circle around the camera. Far streets stay, dimmed.
      if (!inView(line)) continue;
      const key = roadKey(cls, line);
      if (seen.has(key)) continue;
      seen.add(key);
      const brunnel = String(feature.properties?.brunnel ?? '');
      const bridgeTag = feature.properties?.bridge;
      const bridge = brunnel === 'bridge' || bridgeTag === 'yes' || bridgeTag === 1 || bridgeTag === true;
      const rampTag = feature.properties?.ramp;
      const ramp = rampTag === 'yes' || rampTag === 1 || rampTag === true;
      const lanes = laneCount(feature.properties?.lanes);
      const service = String(feature.properties?.service ?? '');
      // Parking aisles and driveways stay mapped. Drawing each one as a ribbon
      // paints a comb of outlines through the block. The lot surface stays.
      // OpenMapTiles leaves most of those ways as untagged service, and the
      // baked lots cover only a few of them, so an untagged service ribbon
      // still draws the comb. Alleys stay: they are the street behind the block.
      if (parkingRibbon(service)) continue;
      if (cls === 'service' && service !== 'alley') continue;
      if (cls === 'service' && longmontLotContains(mid[0], mid[1])) continue;
      ranked.push({ dist, cls, line: filletLine(line), raw: line, bridge, ramp, lanes, trail: false, curb: true });
    }
  }
  ranked.sort((a, b) => a.dist - b.dist);
  const close = zoom >= 15.2;
  const seatLine = (cls: string, line: [number, number][], bridge: boolean, width: number, dist: number, trail: boolean, raw: [number, number][], curb = true) => {
    attempted += 1;
    const grade = maxGradeForClass(cls);
    // Near streets get the finer sample. Farther streets in the same view stay
    // on the previous step so this pass does not reseat the whole horizon.
    const fine = close && dist <= radius;
    // Polygon edges carry the close detail. A 3 m sample doubled the mesh and
    // the view already seats every street in frame.
    const step = fine ? 4 : close ? 8 : ROAD_SAMPLE_M;
    const cap = fine ? 260 : close ? 160 : 80;
    const profile = smoothRoadProfile(overlapEnds(line), sampleTrue, grade, step, cap);
    const runs = profile ? [profile] : coveredRoadRuns(overlapEnds(line), sampleTrue, step, cap);
    if (!runs.length) {
      missed += 1;
      return;
    }
    const base = trail ? (night >= 0.35 ? '#6a645c' : '#b7b1a8') : streetColor(cls, night);
    const fill = glowRgba(hexRgba(base));
    const fade = dist > radius ? Math.max(0.42, 1 - (dist - radius) / (radius * 1.6)) : 1;
    fill[3] = Math.round(fill[3] * fade);
    // Only the streets that were already flattening the mesh stay in the corridor set.
    // Adding the neighborhood streets must not rebuild the terrain.
    const flatten = !trail && dist <= radius;
    // Corridor samples stay on the previous step and the unfilleted line, so the
    // graded mesh is not rebuilt just because the drawn ribbon got finer.
    let bed: ProfileSample[] | null = null;
    if (flatten && !bridge) {
      const oldStep = close ? 6 : ROAD_SAMPLE_M;
      const oldCap = close ? 220 : 80;
      bed = smoothRoadProfile(overlapEnds(raw), sampleTrue, grade, oldStep, oldCap);
    }
    for (const run of runs) {
      // Bridges keep the abutment chord. Ground ribbons are split and lifted
      // so the terrain mesh cannot cut a notch through the pavement.
      const seated = bridge
        ? bridgeDeck(run)
        : raiseProfileToTerrain(densifyProfile(run, fine ? 4 : 6), sampleMeshTrue, width / 2 + (curb ? 0.7 : 0));
      pushRoad(out, seated, width, cls, zoom, ex, casingColor, fill, walkColor, bridge, trail, flatten, bed, curb);
      bed = null;
    }
  };
  for (const item of ranked) {
    let width = item.trail ? 2.6 : ribbonWidthM(item.cls, zoom, ex, item.lanes);
    if (width == null) continue;
    if (item.ramp) width = Math.min(width, item.cls === 'motorway' || item.cls === 'trunk' ? 9 : 7.5);
    seatLine(item.cls, item.line, item.bridge, width, item.dist, item.trail, item.raw, item.curb);
  }
  if (zoom >= 15) {
    const streetCells = indexStreetSamples(ranked.map((item) => item.raw));
    for (const feature of query(map, 'transportation', ['match', ['get', 'class'], ['path', 'footway', 'cycleway', 'pedestrian'], true, false])) {
      const cls = String(feature.properties?.class ?? 'path');
      for (const line of asLines(feature.geometry)) {
        if (line.length < 2 || !inView(line)) continue;
        const mid = line[Math.floor(line.length / 2)];
        const dist = meters(camLng, camLat, mid[0], mid[1]);
        const key = roadKey(`trail:${cls}`, line);
        if (seen.has(key)) continue;
        seen.add(key);
        // Sidewalks and lot walks that follow a street stack a second outline.
        // A path away from the street, including the creek trail, stays.
        if (pathFollowsStreet(line, streetCells)) continue;
        if (lineMeters(line) < 16 && (nearIndexedStreet(line[0], streetCells) || nearIndexedStreet(line[line.length - 1], streetCells))) continue;
        const drawn = filletLine(line);
        seatLine(cls, drawn, false, 3.2, dist, true, line, false);
      }
    }
  }
  if (out.fills.length < 8) {
    for (const extra of horizonRoadLines(map)) {
      const width = ribbonWidthM(extra.cls, zoom, ex);
      if (width == null) continue;
      seatLine(extra.cls, extra.line, false, width, 0, false, extra.line);
      if (out.fills.length >= ROAD_CAP) break;
    }
  }
  out.missedDem = attempted > 0 && out.fills.length === 0 && missed > 0;
  return out;
}

function roadPath(samples: ProfileSample[], exaggeration: number): [number, number, number][] {
  const ex = exaggeration > 0.05 ? exaggeration : 1;
  return samples.map((sample) => [sample.lng, sample.lat, sample.z * ex + ROAD_LIFT_M]);
}

function pushRoad(
  out: RoadGeometry,
  profile: ProfileSample[],
  width: number,
  cls: string,
  zoom: number,
  exaggeration: number,
  _edgeColorHex: [number, number, number, number],
  fillColor: [number, number, number, number],
  walkColor: [number, number, number, number],
  bridge = false,
  trail = false,
  flatten = true,
  bedProfile: ProfileSample[] | null = null,
  curb = true,
): void {
  const path = roadPath(profile, exaggeration);
  const half = width / 2;
  const stroke: RoadStroke = {
    path,
    width,
    color: fillColor,
    casing: _edgeColorHex,
    floor: roadFloorPx(cls),
    quads: ribbonQuads(profile, half, exaggeration),
    curb: curb ? ribbonQuads(profile, half + 0.7, exaggeration, ROAD_LIFT_M - 0.05) : [],
  };
  if (trail) out.trails.push(stroke);
  else out.fills.push(stroke);
  // Neighborhood streets keep one surface and one curb. Center dashes and
  // sidewalk strokes stacked into nested rings on the same pavement.
  const neighborhood = neighborhoodStreet(cls);
  if (!trail && !neighborhood && zoom >= 15 && width >= 8) {
    out.marks.push({ ...stroke, width: 0.42, color: [188, 192, 196, Math.round(fillColor[3] * 0.78)] });
  }
  const sidewalk = !trail && !neighborhood && zoom >= SIDEWALK_MIN_ZOOM && wantsSidewalk(cls);
  if (sidewalk) {
    const shift = curbOffsetMeters(width);
    for (const side of [shift, -shift]) {
      out.walks.push({
        path: roadPath(offsetProfile(profile, side), exaggeration),
        width: SIDEWALK_WIDTH_M,
        color: walkColor,
        casing: walkColor,
        floor: 1.2,
        quads: [],
        curb: [],
      });
    }
  }
  const bed = half + (sidewalk ? SIDEWALK_WIDTH_M + 1 : 0);
  const corridor = bedProfile && bedProfile.length >= 2 ? bedProfile : null;
  if (!bridge && flatten && corridor) out.corridors.push({
    id: `${cls}:${corridor[0].lng.toFixed(5)}:${corridor[0].lat.toFixed(5)}:${corridor[corridor.length - 1].lng.toFixed(5)}:${corridor.length}`,
    samples: corridor.map((s) => ({ lng: s.lng, lat: s.lat, z: s.z })),
    halfWidthM: bed,
  });
  out.seats.push(...edgeSeats(profile, half, exaggeration));
}

function floorMinPx(floor: number, zoom: number): { fill: number; casing: number } {
  const cls = floor >= 3.2 ? 'motorway' : floor >= 2.4 ? 'primary' : 'residential';
  return roadMinPixels(cls, zoom);
}

function drapedRoadLayer(id: string): boolean {
  return id.startsWith('tpl-road-') || id === 'tpl-street-names' || id === 'tpl-lm-lot';
}

/** Put the ribbons on the bridge before the building pass. A later far-building job must not be the first time the streets exist. */
function publishDrapedRoads(
  map: MapLibreMap,
  roads: RoadGeometry,
  surfaceLayers: Layer[],
  night: number,
  zoom: number,
): void {
  const kept = getCityDeckLayers().filter((layer) => !drapedRoadLayer(String(layer.id ?? '')));
  const labels = labelsOn && zoom >= STREET_MIN_ZOOM ? streetNameLayer(map, zoom) : null;
  setCityDeckLayers([
    ...surfaceLayers,
    ...roadLayers(roads, map.getCenter().lat, night, zoom),
    ...(labels ? [labels] : []),
    ...kept,
  ]);
}

function streetNameLayer(map: MapLibreMap, zoom: number): TextLayer<StreetGlyph> | null {
  if (!labelsOn) return null;
  const canvas = map.getCanvas();
  const labelSize = cssLabelSize(
    canvas?.clientWidth || 0,
    canvas?.clientHeight || 0,
    canvas?.width || 0,
    canvas?.height || 0,
  );
  const center = map.getCenter();
  const streetView: StreetView = {
    centerLng: center.lng,
    centerLat: center.lat,
    zoom,
    pitch: map.getPitch(),
    bearing: map.getBearing(),
    width: labelSize.width,
    height: labelSize.height,
  };
  const terrain = (lng: number, lat: number) => sampleSeatingTerrain(map, lng, lat);
  const streetLabels: StreetGlyph[] = [];
  for (const row of streetLabelPoints(namedRoads(map), streetLabelBlocks(map), streetView, [...reservedLabels(), ...renderedSymbolBoxes(map, streetView)], (lng, lat) => {
    const screen = projectLabel(map, lng, lat, streetView);
    return screen ? { x: screen.x, y: screen.y } : null;
  })) {
    const z = seatOnTerrain(row.lng, row.lat, terrain);
    if (z == null) continue;
    streetLabels.push({
      position: [row.lng, row.lat, z + row.liftM],
      text: row.text,
      sizePx: row.sizePx,
      opacity: row.opacity,
    });
  }
  if (!streetLabels.length) return null;
  return new TextLayer<StreetGlyph>({
    id: 'tpl-street-names',
    data: streetLabels,
    pickable: false,
    billboard: true,
    fontFamily: 'Noto Sans, sans-serif',
    fontSettings: { sdf: true },
    outlineWidth: 4,
    outlineColor: [11, 16, 22, 230],
    getPosition: (row) => row.position,
    getText: (row) => row.text,
    getSize: (row) => row.sizePx,
    sizeUnits: 'pixels',
    sizeMaxPixels: 13,
    getColor: (row) => [231, 237, 244, row.opacity],
    getTextAnchor: 'middle',
    getAlignmentBaseline: 'center',
    parameters: {
      // Buildings write depth. A street name has to stay readable when a
      // roof crosses the glyph, so the label ignores that depth.
      depthCompare: 'always',
      depthWriteEnabled: false,
    },
  });
}

function streetLabelBlocks(map: MapLibreMap): { ring: LngLat[]; heightM: number }[] {
  const blocks: { ring: LngLat[]; heightM: number }[] = [];
  for (const feature of query(map, 'building')) {
    const sized = heightOf(feature.properties);
    for (const ring of asRings(feature.geometry)) {
      if (ring.length < 3) continue;
      blocks.push({ ring: ring as LngLat[], heightM: sized.lift + sized.height });
    }
  }
  return blocks;
}

function roadLayers(roads: RoadGeometry, lat: number, night: number, zoom: number): (PathLayer<RoadStroke> | PolygonLayer<{ polygon: [number, number, number][]; color: [number, number, number, number] }>)[] {
  const common = {
    widthUnits: 'meters' as const,
    widthScale: ribbonWidthScale(lat),
    capRounded: true,
    jointRounded: true,
    pickable: false,
    // A boolean `material: false` still runs the sun shader, which repaints a
    // night fill with the day light. Unlit keeps the authored color.
    material: { unlit: true, ambient: 1, diffuse: 0, shininess: 1, specularColor: [0, 0, 0] } as const,
    updateTriggers: { getColor: `${night.toFixed(2)}:${zoom.toFixed(1)}` },
  };
  const layers: (PathLayer<RoadStroke> | PolygonLayer<{ polygon: [number, number, number][]; color: [number, number, number, number] }>)[] = [];
  const surfaces = [...roads.trails, ...roads.fills];
  const curb = surfaces.flatMap((row) => row.curb.map((polygon) => ({ polygon, color: row.casing })));
  const fill = surfaces.flatMap((row) => row.quads.map((polygon) => ({ polygon, color: row.color })));
  // Trails already have a polygon surface and curb. The extra path strokes
  // drew a second outline beside that surface.
  if (curb.length) {
    layers.push(new PolygonLayer<{ polygon: [number, number, number][]; color: [number, number, number, number] }>({
      id: 'tpl-road-casing-surface',
      data: curb,
      pickable: false,
      filled: true,
      stroked: false,
      extruded: false,
      material: { unlit: true, ambient: 1, diffuse: 0, shininess: 1, specularColor: [0, 0, 0] } as never,
      // Write depth so a creek drawn later cannot paint across the deck.
      parameters: { depthCompare: 'less-equal', depthWriteEnabled: true },
      getPolygonOffset: () => [-1, -1],
      getPolygon: (row) => row.polygon,
      getFillColor: (row) => row.color,
    }));
  }
  if (fill.length) {
    layers.push(new PolygonLayer<{ polygon: [number, number, number][]; color: [number, number, number, number] }>({
      id: 'tpl-road-fill-surface',
      data: fill,
      pickable: false,
      filled: true,
      stroked: false,
      extruded: false,
      material: { unlit: true, ambient: 1, diffuse: 0, shininess: 1, specularColor: [0, 0, 0] } as never,
      parameters: { depthCompare: 'less-equal', depthWriteEnabled: true },
      getPolygonOffset: () => [-2, -2],
      getPolygon: (row) => row.polygon,
      getFillColor: (row) => row.color,
    }));
  }
  if (roads.marks.length) {
    layers.push(new PathLayer<RoadStroke>({
      ...common,
      id: 'tpl-road-center',
      data: roads.marks,
      widthMinPixels: 1.15,
      parameters: ROAD_PASS,
      getPolygonOffset: () => [-3, -3],
      getPath: (row) => row.path,
      getColor: (row) => row.color,
      getWidth: (row) => row.width,
    }));
  }
  if (roads.walks.length) {
    layers.push(new PathLayer<RoadStroke>({
      ...common,
      id: 'tpl-road-walk',
      data: roads.walks,
      widthMinPixels: 0.35,
      parameters: ROAD_PASS,
      getPolygonOffset: () => [-1, -2],
      getPath: (row) => row.path,
      getColor: (row) => row.color,
      getWidth: (row) => row.width,
    }));
  }
  return layers;
}

function syncCorridors(map: MapLibreMap, zoom: number, corridors: TerrainCorridor[], camLng: number, camLat: number): void {
  if (zoom < STREET_MIN_ZOOM) {
    const rev = setTerrainCorridorGroup('roads', []);
    if (rev !== corridorRev) {
      corridorRev = rev;
      reloadGradedTerrain(map);
    }
    return;
  }
  const rev = setTerrainCorridorGroup('roads', corridors);
  const key = `${camLng.toFixed(2)}|${camLat.toFixed(2)}|${zoom.toFixed(0)}`;
  if (key !== reloadKey) {
    reloadKey = key;
    reloadBudget = 0;
  }
  if (rev === corridorRev) return;
  corridorRev = rev;
  if (reloadBudget >= 3) return;
  reloadBudget += 1;
  pendingResample = true;
  // Rebuilding the mesh in the same turn as the first ribbon publish froze the
  // street camera. Let the seated roads paint, then flatten the corridors.
  window.setTimeout(() => reloadGradedTerrain(map), 2800);
}

function seatKey(seats: EdgeSeat[]): string {
  if (!seats.length) return '0';
  let acc = seats.length;
  const step = Math.max(1, Math.floor(seats.length / 12));
  for (let i = 0; i < seats.length; i += step) acc += Math.round(seats[i].z);
  return String(acc);
}

function syncSeats(map: MapLibreMap, seats: EdgeSeat[]): void {
  const key = seatKey(seats);
  if (key === seatStamp) return;
  seatStamp = key;
  setRoadEdgeSeats(seats);
  reseatLamps(map);
}

function hideFlatFootprints(map: MapLibreMap, hide: boolean): void {
  if (!map.getLayer(BUILDING_FILL)) return;
  if (fillOpacity === undefined || fillOpacity === 0) {
    try {
      const current = map.getPaintProperty(BUILDING_FILL, 'fill-opacity');
      fillOpacity = current === 0 || current == null ? 1 : current;
    } catch { fillOpacity = 1; }
  }
  // The flat fill stays until a volume is actually on the map. Hiding it early left street outlines.
  let volumeShown = false;
  if (map.getLayer(BUILDING_VOLUME_ID)) {
    try { volumeShown = map.getLayoutProperty(BUILDING_VOLUME_ID, 'visibility') !== 'none'; } catch { volumeShown = true; }
  }
  const reallyHide = !buildingsOn || (hide && volumeShown);
  try {
    map.setLayoutProperty(BUILDING_FILL, 'visibility', reallyHide ? 'none' : 'visible');
    map.setPaintProperty(BUILDING_FILL, 'fill-opacity', reallyHide ? 0 : fillOpacity as never);
    if (reallyHide) map.setPaintProperty(BUILDING_FILL, 'fill-outline-color', 'rgba(0,0,0,0)');
  } catch { /* the fill is optional */ }
}

function streetNamesPublished(): boolean {
  return getCityDeckLayers().some((layer) => {
    if (String(layer.id ?? '') !== 'tpl-street-names') return false;
    const data = (layer.props as { data?: unknown }).data;
    return Array.isArray(data) && data.length > 0;
  });
}

function stockHeldUntilRibbons(): boolean {
  return roadsOn && !roadRibbonsDrawn();
}

function roadRibbonsDrawn(): boolean {
  return getCityDeckLayers().some((layer) => {
    const id = String(layer.id ?? '');
    if (!id.startsWith('tpl-road-fill')) return false;
    const data = (layer.props as { data?: unknown }).data;
    return Array.isArray(data) && data.length > 0;
  });
}

interface SrcFeature {
  id?: string | number;
  geometry?: { type: string; coordinates: unknown };
  properties?: Record<string, unknown> | null;
}

function featureBuildingId(feature: SrcFeature): string | null {
  const raw = feature.id ?? feature.properties?.osm_id ?? feature.properties?.osmid ?? feature.properties?.id;
  if (raw == null || raw === '' || raw === 0 || raw === '0') return null;
  return String(raw);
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

function namedRoads(map: MapLibreMap): { name: string; line: [number, number][]; kind: string }[] {
  const out: { name: string; line: [number, number][]; kind: string }[] = [];
  for (const feature of query(map, 'transportation_name')) {
    const name = primaryName(String(feature.properties?.name ?? ''));
    if (!name) continue;
    const kind = String(feature.properties?.class ?? '');
    for (const line of asLines(feature.geometry)) {
      if (line.length >= 2) out.push({ name, line, kind });
    }
  }
  return out;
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

/** Full walls and outlines stay inside this disk. Past it, masses are one flat extrusion. */
function detailRadius(zoom: number): number {
  return Math.min(1600, Math.max(280, 9000 / 2 ** (zoom - 14)));
}

function plantCover(map: MapLibreMap): (lng: number, lat: number) => boolean {
  const rings: LngLat[][] = [];
  try {
    for (const feature of map.querySourceFeatures('tpl-grid3d-plant-foot') as SrcFeature[]) {
      for (const ring of asRings(feature.geometry)) rings.push(ring as LngLat[]);
    }
  } catch { /* plants are optional */ }
  return (lng, lat) => rings.some((ring) => pointInRing(lng, lat, ring));
}

function ringIsRound(ring: LngLat[]): boolean {
  if (ring.length < 8) return false;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [lng, lat] of ring) {
    if (lng < minX) minX = lng;
    if (lng > maxX) maxX = lng;
    if (lat < minY) minY = lat;
    if (lat > maxY) maxY = lat;
  }
  const w = maxX - minX;
  const h = maxY - minY;
  if (w <= 0 || h <= 0) return false;
  return Math.max(w, h) / Math.min(w, h) < 1.35;
}

function heightOf(props: Record<string, unknown> | null | undefined): { lift: number; height: number } {
  const top = Number(props?.render_height);
  const base = Number(props?.render_min_height);
  const levels = Number(props?.render_levels ?? props?.levels);
  const lift = Number.isFinite(base) && base > 0 ? base : 0;
  let crown = Number.isFinite(top) && top > lift + 1 ? top : Number.NaN;
  if (!Number.isFinite(crown) && Number.isFinite(levels) && levels > 0) crown = lift + levels * 3.2;
  if (!Number.isFinite(crown)) {
    const kind = String(props?.class || '').toLowerCase();
    const fallback = /apartment|commercial|office|industrial|retail|school|hospital|public/.test(kind) ? 12 : /house|detached|residential|garage/.test(kind) ? 5.5 : 7;
    crown = lift + fallback;
  }
  return { lift, height: Math.max(2.4, Math.min(120, crown - lift)) };
}

function skylineDeck(map: MapLibreMap, night: number) {
  const center = map.getCenter();
  const canvas = map.getCanvas();
  const size = cssLabelSize(canvas?.clientWidth || 0, canvas?.clientHeight || 0, canvas?.width || 0, canvas?.height || 0);
  const minDistance = visibleMassRadiusM(map.getZoom(), map.getPitch(), center.lat, size.width, size.height);
  const terrain = (lng: number, lat: number) => sampleSeatingTerrain(map, lng, lat);
  const rows = buildSkyline(
    horizonBuildings(),
    center.lng,
    center.lat,
    Math.max(3500, minDistance),
    night,
    terrain,
  );
  if (!rows.length) return [];
  return [new PolygonLayer({
    id: 'tpl-skyline',
    data: rows,
    extruded: true,
    filled: true,
    stroked: false,
    wireframe: false,
    pickable: false,
    material: { unlit: true, ambient: 1, diffuse: 0, shininess: 1, specularColor: [0, 0, 0] } as const,
    getPolygon: (row: { ring: [number, number, number][] }) => row.ring,
    getElevation: (row: { heightM: number }) => row.heightM,
    getFillColor: (row: { color: [number, number, number, number] }) => xrayBuildingColor(row.color),
    parameters: { depthCompare: 'less-equal', depthWriteEnabled: true },
  })];
}

function horizonBuildings() {
  return currentHorizon()?.buildings ?? [];
}

function renderedSymbolBoxes(map: MapLibreMap, view: StreetView): ScreenBox[] {
  const query = (map as MapLibreMap & {
    queryRenderedFeatures?: (geometry?: undefined, options?: { layers?: string[] }) => { properties?: Record<string, unknown>; geometry?: { type?: string; coordinates?: unknown } }[];
  }).queryRenderedFeatures;
  if (!query) return [];
  try {
    const layers = (map.getStyle()?.layers ?? []).filter((layer) => layer.type === 'symbol').map((layer) => layer.id);
    if (!layers.length) return [];
    const features = query(undefined, { layers }).slice(0, 400);
    const boxes: ScreenBox[] = [];
    for (const feature of features) {
      const text = symbolText(feature.properties);
      const anchor = symbolAnchor(feature.geometry);
      if (!text || !anchor) continue;
      const screen = projectLabel(map, anchor[0], anchor[1], view);
      if (!screen) continue;
      const box = labelBox(screen.x, screen.y, text, 12);
      if (!fullyInside(box, view.width, view.height, 0)) continue;
      boxes.push(box);
    }
    return boxes;
  } catch {
    return [];
  }
}

let heldRoads: { night: boolean; roads: RoadGeometry } | null = null;

function publishMasses(map: MapLibreMap, night: number): void {
  if (!sceneOn) {
    if (massStamp !== 'off') setCityDeckLayers([]);
    massStamp = 'off';
    return;
  }
  try {
    setBuildingVolumeVisible(buildingsOn);
    syncBuildingVolume(map, night);
  } catch { /* vector tiles still loading */ }
  const center = map.getCenter();
  const zoom = map.getZoom();
  const ex = meshExaggeration(map);
  night = settledRoadNight(night, fullNight);
  const cameraKey = `${center.lng.toFixed(3)}|${center.lat.toFixed(3)}|${zoom.toFixed(1)}|${night.toFixed(2)}|${ex.toFixed(2)}|${buildingsOn ? 1 : 0}|${horizonRevision()}`;
  const viewKey = `${cameraKey}|${terrainRevision()}`;
  if (viewKey === massStamp) return;
  // Terrain tiles keep arriving after the streets are seated. Rebuilding on
  // every tile froze the production page and the local check never saw the ribbons.
  if (cameraKey === cameraStamp && roadRibbonsDrawn() && zoom >= STREET_MIN_ZOOM) {
    // The street pass can finish before the lot bake seats. Do that seat here
    // without rebuilding the far buildings, or the lots never appear.
    if (centerInLongmont(center.lng, center.lat) && !getCityDeckLayers().some((layer) => layer.id === 'tpl-lm-lot')) {
      const lots = longmontPavementLayers(map, night, zoom);
      if (lots?.layers.length && heldRoads) {
        publishDrapedRoads(map, heldRoads.roads, lots.layers, night, zoom);
      } else {
        massStamp = '';
        schedule(map, 900);
        return;
      }
    }
    massStamp = viewKey;
    // Do not restart this timer on every tile. A fresh tile kept arriving and
    // the reseat, including the parking lots, never ran.
    if (!reseatTimer) {
      reseatTimer = window.setTimeout(() => {
        reseatTimer = 0;
        massStamp = '';
        roadReseatOnly = true;
        if (sceneOn) schedule(map, 40);
      }, 1600);
    }
    return;
  }
  cameraStamp = cameraKey;
  massStamp = viewKey;
  const cityStarted = performance.now();
  const painted = night;
  // Ribbons and masses sample the drawn tile. Starting that pass before the
  // camera tile exists holds the main thread, and the west view stays at
  // elevation 0 while the DEM callbacks wait.
  if (zoom >= STREET_MIN_ZOOM) {
    const ground = sampleSeatingTerrain(map, center.lng, center.lat);
    if (ground == null || !Number.isFinite(ground)) {
      waitingForDem = true;
      massStamp = '';
      suppressStock(map, zoom, true);
      roadWaitTries += 1;
      schedule(map, roadWaitTries < 16 ? 350 : 900);
      return;
    }
  }
  const local = centerInLongmont(center.lng, center.lat);
  const surface = local && zoom >= STREET_MIN_ZOOM ? longmontPavementLayers(map, painted, zoom) : null;
  const roadStarted = performance.now();
  let roads = roadsOn && zoom >= STREET_MIN_ZOOM ? buildRoads(map, painted, ex, center.lng, center.lat) : emptyRoads();
  perfMark('city-roads', performance.now() - roadStarted, `fills=${roads.fills.length}`);
  const nightPaint = painted >= 0.35;
  if (roads.fills.length) heldRoads = { night: nightPaint, roads };
  else if (heldRoads && heldRoads.night === nightPaint && zoom >= STREET_MIN_ZOOM) roads = heldRoads.roads;
  const roadsDrawing = roads.fills.length > 0 && !roads.missedDem;
  trailsLive = roads.trails.length > 0;
  if (surface?.pending || (zoom >= STREET_MIN_ZOOM && !roadsDrawing)) waitingForDem = true;
  else waitingForDem = false;
  // Lots and ribbons can miss the first pass while the camera tile is still
  // seating. A short retry lets that seat finish. Rebuilding every frame kept
  // the west view from seating towers.
  // Once the ribbons are up, a pending lot seat must not rebuild the whole
  // city every second. That rebuild hid the streets again on the production page.
  const stillWaiting = roadsOn && zoom >= STREET_MIN_ZOOM && !roadsDrawing;
  if (stillWaiting) {
    roadWaitTries += 1;
    massStamp = '';
    schedule(map, roadWaitTries < 16 ? 450 : 1200);
  } else if (surface?.pending && !getCityDeckLayers().some((layer) => layer.id === 'tpl-lm-lot')) {
    roadWaitTries = 0;
    massStamp = '';
    schedule(map, 900);
  } else {
    roadWaitTries = 0;
  }
  const surfaceLayers = surface?.layers?.length
    ? surface.layers
    : getCityDeckLayers().filter((layer) => layer.id === 'tpl-lm-lot');
  // Publish the ribbons before the building pass. The far-building job used to
  // return early after the stock stroke was hidden, and the overlay never
  // received tpl-road-fill-surface.
  if (zoom >= STREET_MIN_ZOOM && (roads.fills.length || surfaceLayers.length)) {
    publishDrapedRoads(map, roads, surfaceLayers, painted, zoom);
  }
  // Hide the stock stroke only once a ribbon is actually on the bridge.
  // An empty ribbon set used to leave the foothills with no roads at all.
  // Roads off hides both the ribbons and the stock stroke.
  suppressStock(map, zoom, stockHeldUntilRibbons());
  if (zoom < STREET_MIN_ZOOM) {
    syncCorridors(map, zoom, [], center.lng, center.lat);
    syncSeats(map, []);
    waitingForDem = false;
  } else if (!roads.missedDem) {
    syncCorridors(map, zoom, roads.corridors, center.lng, center.lat);
    syncSeats(map, roads.seats);
    waitingForDem = false;
  } else waitingForDem = true;
  const showMasses = buildingsOn && zoom >= MASS_MIN_ZOOM && !BUILDING_FACADE_TEXTURE;
  if (labelsOn && streetNamesPublished()) stockRoadNames(map, false);
  else if (!labelsOn || !streetNamesPublished()) stockRoadNames(map, true);
  if (!showMasses) {
    if (!streetNamesPublished()) stockRoadNames(map, true);
    hideFlatFootprints(map, !buildingsOn);
    const labels = labelsOn && zoom >= STREET_MIN_ZOOM ? streetNameLayer(map, zoom) : null;
    const layers = [...surfaceLayers, ...roadLayers(roads, center.lat, night, zoom), ...(labels ? [labels] : []), ...skylineDeck(map, night)];
    if (!layers.length && emptyTries < 8) {
      emptyTries += 1;
      massStamp = '';
    } else {
      if (layers.length) emptyTries = 0;
      massStamp = viewKey;
    }
    setCityDeckLayers(layers);
    return;
  }
  if (farBusy) {
    // The ribbons are already on the bridge. The running far job keeps its
    // buildings and asks for another pass when it finishes.
    farAgain = true;
    massStamp = '';
    schedule(map, 160);
    return;
  }
  // A terrain tile arriving after the streets are up only needs the ribbons
  // reseated. Rebuilding every far mass froze the production street camera.
  if (roadReseatOnly && roadRibbonsDrawn()) {
    roadReseatOnly = false;
    publishDrapedRoads(map, roads, surfaceLayers, painted, zoom);
    massStamp = viewKey;
    perfMark('city-scene', performance.now() - cityStarted, 'road-reseat');
    return;
  }
  roadReseatOnly = false;
  const canvas = map.getCanvas();
  const labelSize = cssLabelSize(
    canvas?.clientWidth || 0,
    canvas?.clientHeight || 0,
    canvas?.width || 0,
    canvas?.height || 0,
  );
  const viewRadius = visibleMassRadiusM(
    zoom,
    map.getPitch(),
    center.lat,
    labelSize.width,
    labelSize.height,
  );
  const nearRadius = Math.min(detailRadius(zoom), viewRadius);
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

  const frame = map.getBounds();
  const west = frame.getWest() - 0.02;
  const east = frame.getEast() + 0.02;
  const south = frame.getSouth() - 0.02;
  const north = frame.getNorth() + 0.02;
  // A pitched unproject can return a box that does not contain the camera.
  // That box is not the town. Fall back to the disk around the camera.
  const boxOk = boundsContain(frame.getWest(), frame.getSouth(), frame.getEast(), frame.getNorth(), center.lng, center.lat);
  const reach = visibleMassRadiusM(zoom, map.getPitch(), center.lat, labelSize.width, labelSize.height);
  const inFrame = (lng: number, lat: number) => {
    if (!boxOk) return meters(center.lng, center.lat, lng, lat) <= reach;
    return lng >= west && lng <= east && lat >= south && lat <= north;
  };
  const lakes: LngLat[][] = [];
  for (const feature of query(map, 'water')) {
    for (const ring of asRings(feature.geometry)) lakes.push(ring);
    if (lakes.length > 80) break;
  }
  const onWater = (lng: number, lat: number) => lakes.some((ring) => pointInRing(lng, lat, ring));
  const NEAR_CAP = 240;
  const coversPlant = plantCover(map);
  const gathered: {
    id: string | null;
    ring: [number, number][];
    zoom: number;
    props: Record<string, unknown> | null | undefined;
  }[] = [];
  for (const foot of cachedFootprints()) {
    gathered.push({ id: foot.id ?? null, ring: foot.ring, zoom: foot.zoom ?? BUILDING_TILE_ZOOM, props: foot.props });
  }
  for (const feature of query(map, 'building')) {
    const id = featureBuildingId(feature);
    for (const ring of asRings(feature.geometry)) {
      const c = centroid(ring);
      if (hasBuildingTile(c[0], c[1])) continue;
      gathered.push({ id, ring, zoom: 13, props: feature.properties });
    }
  }
  const candidates: { key: string; ring: LngLat[]; center: [number, number]; dist: number; props: Record<string, unknown> | null | undefined }[] = [];
  const usedKeys = new Set<string>();
  for (const item of uniqueBuildings(gathered)) {
    const c = centroid(item.ring);
    if (!inFrame(c[0], c[1]) || coversPlant(c[0], c[1]) || onWater(c[0], c[1])) continue;
    const base = `${c[0].toFixed(5)}:${c[1].toFixed(5)}`;
    let key = base;
    let n = 1;
    while (usedKeys.has(key)) key = `${base}#${n++}`;
    usedKeys.add(key);
    candidates.push({ key, ring: item.ring as LngLat[], center: c, dist: meters(center.lng, center.lat, c[0], c[1]), props: item.props });
  }
  ensureBuildingTiles(map, () => {
    massStamp = '';
    tileTries = 0;
    schedule(map, 40);
  });
  const near = chooseNear(candidates, nearRadius, NEAR_CAP, nearHold);
  nearHold = new Set(near.map((item) => item.key));
  const nearKeys = new Set(nearHold);
  const farItems = candidates
    .filter((item) => !nearKeys.has(item.key))
    .sort((a, b) => a.dist - b.dist)
    .slice(0, 3600);
  const slices: Slice[] = [];
  const roofs: Roof[] = [];
  const edges: Edge[] = [];
  const edge = edgeColor(night);
  const farColor = farBuildingColor(night);
  for (const item of near) {
    const graded = seatFootprint(item.ring, terrain);
    const point = graded ? graded.padElev : seatOnTerrain(item.center[0], item.center[1], terrain);
    if (point == null) continue;
    const baseSpill = spillAt(item.center[0], item.center[1]);
    const open = item.ring.length > 1 && item.ring[0][0] === item.ring[item.ring.length - 1][0] && item.ring[0][1] === item.ring[item.ring.length - 1][1]
      ? item.ring.slice(0, -1)
      : item.ring;
    const sized = heightOf(item.props);
    let height = sized.height;
    const lift = sized.lift;
    if (!Number.isFinite(Number(item.props?.render_height)) && ringIsRound(open) && height < 18) height = 18;
    const base = point + lift + BUILDING_CLEAR_M;
    const verts = simplifyFootprint(open, 48);
    if (verts.length < 3) continue;
    for (const band of wallBands(height, night, baseSpill)) {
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
  const streetView: StreetView = {
    centerLng: center.lng,
    centerLat: center.lat,
    zoom,
    pitch: map.getPitch(),
    bearing: map.getBearing(),
    width: labelSize.width,
    height: labelSize.height,
  };
  const streetLabels: StreetGlyph[] = [];
  const named = labelsOn ? namedRoads(map) : [];
  for (const row of streetLabelPoints(named, candidates.map((item) => {
    const sized = heightOf(item.props);
    return { ring: item.ring, heightM: sized.lift + sized.height };
  }), streetView, [...reservedLabels(), ...renderedSymbolBoxes(map, streetView)], (lng, lat) => {
    const screen = projectLabel(map, lng, lat, streetView);
    return screen ? { x: screen.x, y: screen.y } : null;
  })) {
    const z = seatOnTerrain(row.lng, row.lat, terrain);
    if (z == null) continue;
    streetLabels.push({
      position: [row.lng, row.lat, z + row.liftM],
      text: row.text,
      sizePx: row.sizePx,
      opacity: row.opacity,
    });
  }
  if (labelsOn && (streetLabels.length > 0 || streetNamesPublished())) stockRoadNames(map, false);
  const epoch = `${ex.toFixed(2)}|${night.toFixed(1)}|${terrainRevision()}`;
  if (epoch !== farEpoch) {
    farMesh = new Map();
    farEpoch = epoch;
  }
  const wanted = new Set(farItems.map((item) => item.key));
  for (const key of farMesh.keys()) {
    if (!wanted.has(key)) farMesh.delete(key);
  }
  const emit = (rows: FarMass[]) => {
    if (slices.length + rows.length === 0 && candidates.length > 8 && emptyTries < 40) {
      const kept = getCityDeckLayers();
      if (kept.some((layer) => layer.id === 'tpl-building-mass' || layer.id === 'tpl-building-far')) {
        emptyTries += 1;
        massStamp = '';
        schedule(map, 200);
        return;
      }
    }
    if (!buildingsOn) {
      hideFlatFootprints(map, true);
      const labels = labelsOn && zoom >= STREET_MIN_ZOOM ? streetNameLayer(map, zoom) : null;
      const keptLots = surfaceLayers.length
        ? surfaceLayers
        : getCityDeckLayers().filter((layer) => layer.id === 'tpl-lm-lot');
      setCityDeckLayers([
        ...keptLots,
        ...roadLayers(heldRoads && heldRoads.night === (painted >= 0.35) ? heldRoads.roads : roads, center.lat, night, zoom),
        ...(labels ? [labels] : []),
        ...skylineDeck(map, night),
      ]);
      return;
    }
    const volumeOn = Boolean(map.getLayer(BUILDING_VOLUME_ID));
    hideFlatFootprints(map, volumeOn);
    const drawnRoads = heldRoads && heldRoads.night === (painted >= 0.35) ? heldRoads.roads : roads;
    // The far job captured the lot layers from the pass that started it. A later
    // seat can publish the lots, and this emit must not wipe them.
    const drawnLots = surfaceLayers.length
      ? surfaceLayers
      : getCityDeckLayers().filter((layer) => layer.id === 'tpl-lm-lot');
    const masses = volumeOn ? [] : [
      new PolygonLayer<FarMass>({
        id: 'tpl-building-far',
        data: rows,
        extruded: true,
        filled: true,
        stroked: false,
        wireframe: false,
        pickable: true,
        material: { ...farBuildingMaterial(night), ambient: shadeAmbient(farBuildingMaterial(night).ambient) },
        getPolygonOffset: () => [-1, -1],
        getPolygon: (row) => row.ring,
        getElevation: (row) => row.height,
        getFillColor: () => xrayBuildingColor(farColor),
      }),
      new PolygonLayer<FarMass>({
        id: 'tpl-building-far-roof',
        data: rows,
        extruded: false,
        filled: true,
        stroked: false,
        pickable: false,
        material: { ...farBuildingMaterial(night), ambient: shadeAmbient(farBuildingMaterial(night).ambient) },
        getPolygonOffset: () => [-2, -2],
        getPolygon: (row) => row.ring.map(([lng, lat, z]) => [lng, lat, z + row.height]),
        getFillColor: () => xrayBuildingColor(farRoofColor(night)),
      }),
      new PolygonLayer<Slice>({
        id: 'tpl-building-mass',
        data: slices,
        extruded: true,
        filled: true,
        stroked: false,
        wireframe: false,
        pickable: true,
        material: { ...buildingMaterial(night), ambient: shadeAmbient(buildingMaterial(night).ambient) },
        getPolygonOffset: () => [-1, -1],
        getPolygon: (row) => row.ring,
        getElevation: (row) => row.height,
        getFillColor: (row) => xrayBuildingColor(row.color),
      }),
      new PolygonLayer<Roof>({
        id: 'tpl-building-roof',
        data: roofs,
        extruded: false,
        filled: true,
        stroked: true,
        pickable: false,
        material: { ...buildingMaterial(night), ambient: shadeAmbient(buildingMaterial(night).ambient) },
        getPolygonOffset: () => [-2, -2],
        getPolygon: (row) => row.ring,
        getFillColor: (row) => xrayBuildingColor(row.color),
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
    ];
    setCityDeckLayers([
      ...drawnLots,
      ...roadLayers(drawnRoads, center.lat, night, zoom),
      ...skylineDeck(map, night),
      new TextLayer<StreetGlyph>({
        id: 'tpl-street-names',
        data: streetLabels,
        pickable: false,
        billboard: true,
        fontFamily: 'Noto Sans, sans-serif',
        fontSettings: { sdf: true },
        outlineWidth: 4,
        outlineColor: [11, 16, 22, 230],
        getPosition: (row) => row.position,
        getText: (row) => row.text,
        getSize: (row) => row.sizePx,
        sizeUnits: 'pixels',
        sizeMaxPixels: 13,
        getColor: (row) => [231, 237, 244, row.opacity],
        getTextAnchor: 'middle',
        getAlignmentBaseline: 'center',
        parameters: {
          depthCompare: 'always',
          depthWriteEnabled: false,
        },
      }),
      ...masses,
    ]);
  };
  const visibleFar = () => {
    const rows: FarMass[] = [];
    for (const item of farItems) {
      if (nearKeys.has(item.key)) continue;
      const mesh = farMesh.get(item.key);
      if (mesh) rows.push(mesh);
    }
    shownFar = rows;
    return rows;
  };
  const pending = farItems.filter((item) => !farMesh.has(item.key));
  if (!pending.length) {
    const rows = visibleFar();
    emit(rows);
    const bare = roads.fills.length === 0 && slices.length === 0 && rows.length === 0;
    if (bare && emptyTries < 8) {
      emptyTries += 1;
      massStamp = '';
    } else {
      if (!bare) emptyTries = 0;
      massStamp = viewKey;
    }
    perfMark('city-scene', performance.now() - cityStarted, `near=${near.length} far=${rows.length} kept`);
    return;
  }
  // Meshes already seated stay on screen. A zoom only changes which of them
  // are in the near set. New footprints are seated once and then kept.
  farBusy = true;
  emit(visibleFar());
  const job = ++farJob;
  let index = 0;
  let missed = 0;
  const step = () => {
    if (job !== farJob || !sceneOn || !buildingsOn) {
      farBusy = false;
      return;
    }
    // The seating job captured the day factor. Night has since settled, so
    // another emit would paint the cool gray over the warm ribbons.
    if (Math.abs(nightT - night) > 0.2) {
      farBusy = false;
      farAgain = false;
      massStamp = '';
      schedule(map, 30);
      return;
    }
    if (isCameraMoving()) {
      window.setTimeout(step, 140);
      return;
    }
    const sliceStarted = performance.now();
    const end = Math.min(pending.length, index + 12);
    for (; index < end; index++) {
      const item = pending[index];
      const point = seatOnTerrain(item.center[0], item.center[1], terrain);
      if (point == null) {
        missed += 1;
        continue;
      }
      const { lift, height } = heightOf(item.props);
      const open = item.ring.length > 1 && item.ring[0][0] === item.ring[item.ring.length - 1][0] && item.ring[0][1] === item.ring[item.ring.length - 1][1]
        ? item.ring.slice(0, -1)
        : item.ring;
      const budget = item.dist > 5000 ? 12 : item.dist > 1800 ? 16 : 24;
      const verts = simplifyFootprint(open, budget);
      if (verts.length < 3) continue;
      farMesh.set(item.key, {
        key: item.key,
        ring: verts.map(([lng, lat]) => [lng, lat, point + lift + BUILDING_CLEAR_M]),
        height,
      });
      // Keep the page answering while the far masses seat. The streets are already drawn.
      if (performance.now() - sliceStarted > 8) {
        index += 1;
        break;
      }
    }
    if (index < pending.length) {
      if (index % 240 === 0) emit(visibleFar());
      window.setTimeout(step, 16);
      return;
    }
    const rows = visibleFar();
    const unsettled = missed > 30 && pending.length > 0 && missed > pending.length * 0.25;
    if (!unsettled) tileTries = 0;
    emit(rows);
    farBusy = false;
    if (farAgain || (unsettled && tileTries < 8)) {
      farAgain = false;
      if (unsettled) tileTries += 1;
      massStamp = '';
      schedule(map, unsettled ? 400 : 40);
      perfMark('city-scene', performance.now() - cityStarted, `near=${near.length} far=${rows.length} held`);
      return;
    }
    const bare = roads.fills.length === 0 && slices.length === 0 && rows.length === 0;
    if (bare && emptyTries < 8) {
      emptyTries += 1;
      massStamp = '';
    } else {
      if (!bare) emptyTries = 0;
      massStamp = viewKey;
    }
    perfMark('city-scene', performance.now() - cityStarted, `near=${near.length} far=${rows.length}`);
  };
  if (pending.length) window.setTimeout(step, 0);
  else step();
}

function refresh(map: MapLibreMap): void {
  if (!sceneOn || !map.getStyle()) return;
  try {
    dropPixelStreets(map);
    suppressStock(map, map.getZoom(), stockHeldUntilRibbons());
    if (labelsOn && streetNamesPublished()) stockRoadNames(map, false);
    else stockRoadNames(map, true);
    legibleRoadNames(map);
    const center = map.getCenter();
    requestHorizon(center.lng, center.lat, () => schedule(map, 80));
    try { syncRangeRelief(map); } catch { /* DEM source still settling */ }
    syncPlaceLayers(map, nightT);
    try { syncPeakLayer(map); } catch { /* peak labels follow the next settle */ }
    publishMasses(map, nightT);
  } catch (err) {
    massStamp = '';
    console.warn('[city] scene update failed', err);
  }
}

function schedule(map: MapLibreMap, delay: number): void {
  if (isCameraMoving()) return;
  if (timer) window.clearTimeout(timer);
  timer = window.setTimeout(() => {
    timer = 0;
    if (isCameraMoving()) return;
    refresh(map);
  }, delay);
}

function hook(map: MapLibreMap): void {
  const host = map as MapLibreMap & { __tplCityHooked?: boolean };
  if (host.__tplCityHooked) return;
  host.__tplCityHooked = true;
  watchTerrainLoads(map);
  subscribeTerrainRevision(() => {
    if (!roadRibbonsDrawn()) {
      massStamp = '';
      farEpoch = '';
    }
    // A tile burst used to restart the full ribbon build immediately. Once the
    // streets are up, wait for the burst to finish so the seated roads stay up.
    if (sceneOn) schedule(map, roadRibbonsDrawn() ? 480 : 40);
  });
  subscribeCityRefresh(() => {
    massStamp = '';
    if (sceneOn) schedule(map, 40);
  });
  subscribeXray(() => {
    massStamp = '';
    farEpoch = '';
    if (sceneOn) schedule(map, 40);
  });
  whenRoadSurfaceReady(() => { massStamp = ''; if (sceneOn) schedule(map, 40); });
  const later = () => { if (sceneOn) schedule(map, 160); };
  map.on('movestart', () => {
    setCameraMoving(true);
    // The draped streets stay up through the gesture. Putting the stock lines
    // back on top of them doubles every road and rebuilds the style mid-drag.
    if (getCityDeckLayers().length === 0) {
      try { restoreStock(map); } catch { /* stock roads stay as they are */ }
    }
  });
  map.on('moveend', () => {
    setCameraMoving(false);
    if (sceneOn) schedule(map, 80);
  });
  map.on('idle', later);
  map.on('zoom', () => {
    if (!sceneOn) return;
    const hide = map.getZoom() >= STREET_MIN_ZOOM;
    if (hide === stockHidden) return;
    stockHidden = hide;
    suppressStock(map, map.getZoom(), stockHeldUntilRibbons());
  });
  map.on('sourcedata', (event) => {
    if (!sceneOn) return;
    const update = event as { sourceId?: string; sourceDataType?: string };
    const terrainId = map.getTerrain()?.source;
    if (
      update.sourceId !== 'openmaptiles'
      && update.sourceId !== 'tpl-grid3d-plant-foot'
      && update.sourceId !== terrainId
    ) return;
    if (update.sourceId === 'tpl-grid3d-plant-foot') massStamp = '';
    if (update.sourceId === terrainId) {
      pendingResample = false;
      waitingForDem = false;
      // Once the ribbons are up, a terrain tile must not throw the seated
      // buildings away. The camera pass reseats after the tile burst settles.
      if (!roadRibbonsDrawn()) {
        massStamp = '';
        farEpoch = '';
      }
    }
    if (update.sourceDataType && update.sourceDataType !== 'content') return;
    if (update.sourceId === 'openmaptiles') massStamp = '';
    schedule(map, 180);
  });
}

/** Drape streets, sidewalks, and seated building masses. Safe to call on every lighting update. */
export function syncCityScene(map: MapLibreMap, night = nightT, fromLighting = false): void {
  sceneOn = true;
  const next = Math.max(0, Math.min(1, night));
  if (fromLighting) {
    if (next >= 0.85) fullNight = true;
    else if (next <= 0.2) fullNight = false;
  } else if (next >= 0.85) {
    fullNight = true;
  }
  nightT = fullNight ? 1 : next;
  if (!map.getStyle()) return;
  hook(map);
  try {
    dropPixelStreets(map);
    suppressStock(map, map.getZoom(), stockHeldUntilRibbons());
  } catch (err) {
    console.warn('[city] streets skipped', err);
  }
  schedule(map, 40);
}

export function setCityBuildings(map: MapLibreMap, on: boolean): void {
  buildingsOn = on;
  if (!on) farJob += 1;
  setBuildingVolumeVisible(on);
  try { syncBuildingVolume(map, nightT); } catch { /* vector tiles still loading */ }
  notifyFilters();
  if (!sceneOn) return;
  massStamp = '';
  schedule(map, 0);
}

export function setCityRoads(map: MapLibreMap, on: boolean): void {
  roadsOn = on;
  massStamp = '';
  notifyFilters();
  if (!sceneOn) return;
  schedule(map, 0);
}

export function setCityLabels(map: MapLibreMap, on: boolean): void {
  labelsOn = on;
  massStamp = '';
  notifyFilters();
  if (!sceneOn) return;
  schedule(map, 0);
}

/** Remove the draped city and give the basemap roads back. */
export function clearCityScene(map: MapLibreMap): void {
  sceneOn = false;
  fullNight = false;
  heldRoads = null;
  roadNamesHeld = false;
  nearHold = new Set();
  shownFar = [];
  farBusy = false;
  farAgain = false;
  farMesh = new Map();
  farEpoch = '';
  if (timer) window.clearTimeout(timer);
  timer = 0;
  if (reseatTimer) window.clearTimeout(reseatTimer);
  reseatTimer = 0;
  roadReseatOnly = false;
  cameraStamp = '';
  massStamp = '';
  corridorRev = -1;
  pendingResample = false;
  waitingForDem = false;
  emptyTries = 0;
  roadWaitTries = 0;
  seatStamp = '';
  setCityDeckLayers([]);
  try { clearPeakLayer(map); } catch { /* style already gone */ }
  setRoadEdgeSeats([]);
  try { reseatLamps(map); } catch { /* lamps follow the next night pass */ }
  try { restoreStock(map); } catch { /* style already gone */ }
  try { hideFlatFootprints(map, false); } catch { /* optional */ }
  try { stockRoadNames(map, true); } catch { /* style already gone */ }
  try { dropPixelStreets(map); } catch { /* style already gone */ }
  try { if (map.getSource(CURB_SOURCE)) map.removeSource(CURB_SOURCE); } catch { /* already gone */ }
  try {
    setTerrainCorridorGroup('roads', []);
    reloadGradedTerrain(map);
  } catch { /* terrain source already gone */ }
}
