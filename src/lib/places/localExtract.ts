/**
 * A baked public extract for one place. Longmont is the first bbox.
 * Another place is another JSON file plus a row in PLACES — the seat and
 * deck paths do not special-case the city.
 *
 * Street lamps are highway=street_lamp nodes only. Power spans hang only
 * between OSM tower or pole nodes that sit on the way. A line with fewer
 * than two of those is drawn as an unmapped-structure chord, not a guessed pole.
 * National spans still use the 1.5 km pole rule. Longmont also hangs shorter
 * pole-to-pole distribution spans from the same nodes.
 */

import type { Layer } from '@deck.gl/core';
import { PathLayer, PolygonLayer } from '@deck.gl/layers';
import { ScenegraphLayer, SimpleMeshLayer } from '@deck.gl/mesh-layers';
import { modelAsset } from '../grid3d/gltf';
import { markStaysLocal, towerMarks } from '../grid3d/towerMark';
import { isLocalDistributionSpan, seatMappedStructures, type SeatedStructure } from './placeStructures';
import { drawnGridTowerRevision, nearDrawnGridTower } from '../grid3d/towerCover';
import type { SpanDraft, TowerDraft } from '../grid3d/assemble';
import { bearingDeg, haversineM, polylineLengthM, type BBox, type LngLat } from '../grid3d/geo';
import { voltageRgba } from '../grid3d/styleAdapter';
import { seatConductor } from '../grid3d/conductors';
import {
  POLE_SPAN_MAX_M,
  SHIELD_ATTACHMENT_FRACTION,
  spanIsDrawn,
  attachmentFraction,
  classifyStructure,
  hasShieldWire,
  phaseSpacingM,
  structureHeight,
} from '../grid3d/towerHeight';
import { parseVoltageKv, voltageAllowed, voltageBandId } from '../grid3d/voltage';
import { keepVisibleLabels, labelBox, setPlaceLabelBoxes } from '../map/labelCollision';
import { PLACE_NOTE_HALO_PX, PLACE_NOTE_LIFT_M, PLACE_NOTE_MAX_WIDTH_EM, PLACE_NOTE_OFFSET, PLANNING_NOTE, placeNoteAnchor, primaryName, selectPlaceLabels, showsPlanningTag, UNMAPPED_MIN_ZOOM } from '../map/labels';
import { cssLabelSize, projectLabel, type StreetView } from '../terrain/streetLabels';
import { sampleDrawnTerrain, sampleSeatingTerrain } from '../terrain/drawnElevation';
import { roadWidthMeters, waterBodyColor, waterClock } from '../terrain/cityStyle';
import { creekHalfWidths, creekQuads, densifyLngLat } from './creekRibbon';
import { cleanLineElevations, shorelineElevation, waterParts } from '../terrain/surfaceHeights';

export type PlaceBBox = { id: string; west: number; south: number; east: number; north: number };

type PowerNode = { id: number; lon: number; lat: number; power: string; height?: string | null; design?: string | null; voltage?: string | null };
type PowerWay = { id: number; power: string; voltage?: string | null; location?: string | null; name?: string | null; geom: LngLat[] };
type Substation = { id: number; type: string; name?: string | null; voltage?: string | null; operator?: string | null; substation?: string | null; geom: LngLat[] };
type WaterWay = { id: number; name?: string | null; waterway?: string | null; width?: string | null; geom: LngLat[] };
type WaterArea = { id: number; type: string; name?: string | null; water?: string | null; geom?: LngLat[]; rings?: LngLat[][] };
type Utility = { id: number; type: string; name?: string | null; man_made?: string | null; geom: LngLat[] };

export type PlaceExtract = {
  source: string;
  date: string;
  bbox: [number, number, number, number];
  lamps: [number, number, number][];
  powerNodes: PowerNode[];
  powerWays: PowerWay[];
  substations: Substation[];
  waterWays: WaterWay[];
  waterAreas: WaterArea[];
  utilities: Utility[];
};

/** East edge includes Union Reservoir. Lamps were only mapped through -105.05. */
const LONGMONT: PlaceBBox = { id: 'longmont', west: -105.2, south: 40.12, east: -105.0, north: 40.22 };
const LAMP_EAST = -105.05;

/** Registered places. Widen the map by adding a row and a JSON file. */
export const PLACES: PlaceBBox[] = [LONGMONT];

const PLACE_URL: Record<string, () => Promise<PlaceExtract>> = {
  longmont: () => import('../../data/places/longmont.json').then((mod) => mod.default as unknown as PlaceExtract),
};

const loaded = new Map<string, PlaceExtract>();
const loading = new Map<string, Promise<PlaceExtract>>();

export function placeHits(bbox: BBox): PlaceBBox | null {
  for (const place of PLACES) {
    if (bbox.east < place.west || bbox.west > place.east || bbox.north < place.south || bbox.south > place.north) continue;
    return place;
  }
  return null;
}

export function insideMappedLamps(lng: number, lat: number): boolean {
  return PLACES.some((place) => {
    const east = place.id === 'longmont' ? LAMP_EAST : place.east;
    return lng >= place.west && lng <= east && lat >= place.south && lat <= place.north;
  });
}

export function loadPlace(place: PlaceBBox): Promise<PlaceExtract> {
  const ready = loaded.get(place.id);
  if (ready) return Promise.resolve(ready);
  let pending = loading.get(place.id);
  if (!pending) {
    const fetcher = PLACE_URL[place.id];
    pending = fetcher().then((data) => {
      loaded.set(place.id, data);
      return data;
    });
    loading.set(place.id, pending);
  }
  return pending;
}

const MATCH_M = 4;

function meters(lng: number, lat: number, node: PowerNode): number {
  return haversineM([lng, lat], [node.lon, node.lat]);
}

export type PlacePower = {
  towers: TowerDraft[];
  spans: SpanDraft[];
  /** Overhead ways with fewer than two real structures. No invented poles. */
  unmapped: { id: number; voltageKv: number | null; path: LngLat[] }[];
  underground: { id: number; voltageKv: number | null; name: string | null; path: LngLat[] }[];
};

const LOCAL_POLE_MIN_M = 12;

function isDistributionSpan(span: SpanDraft): boolean {
  return isLocalDistributionSpan(span);
}

/** Longmont distribution. The national 1.5 km rule in spanIsDrawn is unchanged. */
function longmontSpanIsDrawn(a: 'tower' | 'pole', b: 'tower' | 'pole', lengthM: number): boolean {
  if (!Number.isFinite(lengthM) || lengthM <= 0) return false;
  if (a === 'pole' || b === 'pole') return lengthM >= LOCAL_POLE_MIN_M && lengthM <= POLE_SPAN_MAX_M;
  return spanIsDrawn(a, b, lengthM);
}

export function placePower(extract: PlaceExtract, bands: Record<string, boolean> | null): PlacePower {
  const nodes = extract.powerNodes.filter((node) => node.power === 'tower' || node.power === 'pole');
  const towers: TowerDraft[] = [];
  const seen = new Set<number>();
  const voltageOnNode = new Map<number, number>();
  for (const way of extract.powerWays) {
    const kv = parseVoltageKv(way.voltage);
    if (kv == null) continue;
    for (const [lng, lat] of way.geom) {
      const node = nodes.find((item) => meters(lng, lat, item) <= MATCH_M);
      if (!node) continue;
      const prev = voltageOnNode.get(node.id);
      if (prev == null || kv > prev) voltageOnNode.set(node.id, kv);
    }
  }
  for (const node of nodes) {
    if (seen.has(node.id)) continue;
    seen.add(node.id);
    const power = node.power === 'pole' ? 'pole' : 'tower';
    const voltageKv = voltageOnNode.get(node.id) ?? parseVoltageKv(node.voltage);
    if (!voltageAllowed(voltageKv, bands)) continue;
    const height = structureHeight({ power, voltageKv, osmHeight: node.height });
    const kind = classifyStructure({ power, voltageKv, design: node.design });
    towers.push({
      id: `osm-node-${node.id}`,
      osmId: node.id,
      lng: node.lon,
      lat: node.lat,
      power,
      kind,
      heightM: height.meters,
      heightEstimated: height.estimated,
      voltageKv,
      design: node.design || null,
      sourceDate: extract.date.slice(0, 10),
    });
  }
  const spans: SpanDraft[] = [];
  const unmapped: PlacePower['unmapped'] = [];
  const underground: PlacePower['underground'] = [];
  const usedPoles = new Set<number>();
  for (const way of extract.powerWays) {
    const voltageKv = parseVoltageKv(way.voltage);
    if (!voltageAllowed(voltageKv, bands)) continue;
    const buried = showsPlanningTag(way);
    if (buried) {
      if (way.geom.length >= 2) underground.push({ id: way.id, voltageKv, name: way.name || null, path: way.geom });
      continue;
    }
    const hits: { index: number; node: PowerNode }[] = [];
    way.geom.forEach((point, index) => {
      const node = nodes.find((item) => meters(point[0], point[1], item) <= MATCH_M);
      if (node) hits.push({ index, node });
    });
    const unique: { index: number; node: PowerNode }[] = [];
    for (const hit of hits) {
      if (unique.some((item) => item.node.id === hit.node.id)) continue;
      unique.push(hit);
    }
    if (unique.length < 2) {
      if (way.geom.length >= 2) unmapped.push({ id: way.id, voltageKv, path: way.geom });
      continue;
    }
    let drew = false;
    for (let i = 1; i < unique.length; i++) {
      const from = unique[i - 1];
      const to = unique[i];
      const slice = way.geom.slice(from.index, to.index + 1);
      if (slice.length < 2) continue;
      const a = towers.find((tower) => tower.osmId === from.node.id);
      const b = towers.find((tower) => tower.osmId === to.node.id);
      if (!a || !b) continue;
      const path = slice.map((point) => [point[0], point[1]] as LngLat);
      path[0] = [a.lng, a.lat];
      path[path.length - 1] = [b.lng, b.lat];
      const lengthM = polylineLengthM(path);
      if (!longmontSpanIsDrawn(a.power, b.power, lengthM)) continue;
      drew = true;
      if (a.power === 'pole') usedPoles.add(a.osmId);
      if (b.power === 'pole') usedPoles.add(b.osmId);
      const shield = hasShieldWire(voltageKv);
      const distribution = (a.power === 'pole' || b.power === 'pole') && (voltageKv == null || voltageKv < 69);
      spans.push({
        id: `way-${way.id}-${a.osmId}-${b.osmId}`,
        wayId: way.id,
        path,
        lengthM,
        voltageKv,
        sourceDate: extract.date.slice(0, 10),
        h1: a.heightM * attachmentFraction(a.kind),
        h2: b.heightM * attachmentFraction(b.kind),
        shield1: shield ? a.heightM * SHIELD_ATTACHMENT_FRACTION : null,
        shield2: shield ? b.heightM * SHIELD_ATTACHMENT_FRACTION : null,
        spacingM: distribution ? 1.8 : phaseSpacingM(voltageKv),
        kindA: a.kind,
        kindB: b.kind,
      });
    }
    if (!drew && way.geom.length >= 2) unmapped.push({ id: way.id, voltageKv, path: way.geom });
  }
  const drawn = towers.filter((tower) => tower.power !== 'pole' || usedPoles.has(tower.osmId));
  return { towers: drawn, spans, unmapped, underground };
}

export function countByVoltage(extract: PlaceExtract): Record<string, { lines: number; towers: number; poles: number; substations: number }> {
  const power = placePower(extract, null);
  const empty = () => ({ lines: 0, towers: 0, poles: 0, substations: 0 });
  const bands: Record<string, ReturnType<typeof empty>> = {};
  const bandOf = (kv: number | null) => (kv == null ? 'untagged' : voltageBandId(kv) || 'other');
  const bump = (kv: number | null, key: 'lines' | 'towers' | 'poles' | 'substations') => {
    const id = bandOf(kv);
    bands[id] = bands[id] || empty();
    bands[id][key] += 1;
  };
  const lineIds = new Set<number>();
  for (const span of power.spans) {
    if (lineIds.has(span.wayId)) continue;
    lineIds.add(span.wayId);
    bump(span.voltageKv, 'lines');
  }
  for (const line of power.unmapped) bump(line.voltageKv, 'lines');
  for (const line of power.underground) bump(line.voltageKv, 'lines');
  for (const tower of power.towers) bump(tower.voltageKv, tower.power === 'pole' ? 'poles' : 'towers');
  for (const sub of extract.substations) bump(parseVoltageKv(sub.voltage), 'substations');
  return bands;
}

const WOOD: [number, number, number, number] = [140, 112, 78, 255];
const UNMAPPED: [number, number, number, number] = [168, 176, 186, 200];
const UNMAPPED_LABEL = 'unmapped structures';
const WARM: [number, number, number] = [255, 236, 210];
const NOTE = PLANNING_NOTE;

type NoteRow = { lng: number; lat: number; text: string; kind: 'unmapped' | 'named' | 'yard'; sort: number };

function screenPlaceLabels(map: {
  getCenter?: () => { lng: number; lat: number };
  getZoom?: () => number;
  getPitch?: () => number;
  getBearing?: () => number;
  getCanvas?: () => { clientWidth: number; clientHeight: number; width: number; height: number };
  project?: (lngLat: [number, number]) => { x: number; y: number };
}, rows: NoteRow[]): NoteRow[] {
  const canvas = map.getCanvas?.();
  if (!canvas || !map.getCenter || !map.getPitch || !map.getBearing || !map.getZoom) {
    setPlaceLabelBoxes([]);
    return rows;
  }
  const size = cssLabelSize(canvas.clientWidth || 0, canvas.clientHeight || 0, canvas.width || 0, canvas.height || 0);
  const center = map.getCenter();
  const view: StreetView = {
    centerLng: center.lng,
    centerLat: center.lat,
    zoom: map.getZoom(),
    pitch: map.getPitch(),
    bearing: map.getBearing(),
    width: size.width,
    height: size.height,
  };
  const projected = [];
  for (const row of rows) {
    const screen = projectLabel(map, row.lng, row.lat, view);
    if (!screen) continue;
    const sizePx = row.kind === 'unmapped' ? 9 : 12;
    const at = placeNoteAnchor(screen.x, screen.y, sizePx);
    projected.push({ ...row, x: at.x, y: at.y, sizePx });
  }
  const kept = keepVisibleLabels(projected, view.width, view.height, [], 8);
  setPlaceLabelBoxes(kept.map((row) => labelBox(row.x, row.y, row.text, row.sizePx)));
  return kept;
}

function syncPlaceNoteLayer(map: object, rows: NoteRow[]): void {
  const live = map as {
    getStyle?: () => { layers?: { type?: string; layout?: { 'text-font'?: string[] } }[] };
    getSource?: (id: string) => { setData?: (data: unknown) => void } | undefined;
    addSource?: (id: string, spec: unknown) => void;
    getLayer?: (id: string) => unknown;
    addLayer?: (layer: unknown) => void;
    moveLayer?: (id: string) => void;
    setLayoutProperty?: (id: string, name: string, value: unknown) => void;
    setPaintProperty?: (id: string, name: string, value: unknown) => void;
  };
  if (!live.getSource || !live.addSource) return;
  let font = ['Noto Sans Regular'];
  for (const layer of live.getStyle?.()?.layers ?? []) {
    const family = layer.layout?.['text-font'];
    if (layer.type === 'symbol' && Array.isArray(family) && family.length) {
      font = family;
      break;
    }
  }
  const data = {
    type: 'FeatureCollection',
    features: rows.map((row) => ({
      type: 'Feature',
      properties: { text: row.text, sort: row.sort, kind: row.kind },
      geometry: { type: 'Point', coordinates: [row.lng, row.lat] },
    })),
  };
  try {
    const source = live.getSource('tpl-place-notes');
    if (source?.setData) source.setData(data);
    else live.addSource('tpl-place-notes', { type: 'geojson', data });
    const layout: Record<string, unknown> = {
      'text-field': ['get', 'text'],
      'text-font': font,
      'text-size': ['match', ['get', 'kind'], 'unmapped', 9, 'yard', 13, 12],
      'text-padding': 14,
      'text-max-width': PLACE_NOTE_MAX_WIDTH_EM,
      'text-optional': true,
      'text-allow-overlap': false,
      'text-ignore-placement': false,
      'symbol-avoid-edges': true,
      'text-keep-upright': true,
      'text-pitch-alignment': 'viewport',
      'text-anchor': ['match', ['get', 'kind'], 'yard', 'bottom', 'top'],
      'text-offset': ['match', ['get', 'kind'], 'yard', ['literal', [0, -1.8]], ['literal', PLACE_NOTE_OFFSET]],
      'symbol-sort-key': ['get', 'sort'],
      'symbol-height-anchor': 'ground',
    };
    const paint: Record<string, unknown> = {
      'text-color': ['match', ['get', 'kind'], 'unmapped', '#8b97a6', '#d7dee6'],
      'text-halo-color': '#0b1016',
      'text-halo-width': ['match', ['get', 'kind'], 'unmapped', 1.1, PLACE_NOTE_HALO_PX],
      'text-opacity': ['match', ['get', 'kind'], 'unmapped', 0.62, 1],
    };
    if (live.getLayer && !live.getLayer('tpl-place-notes')) {
      live.addLayer?.({
        id: 'tpl-place-notes',
        type: 'symbol',
        source: 'tpl-place-notes',
        minzoom: 12,
        layout,
        paint,
      });
    } else {
      for (const [name, value] of Object.entries(layout)) live.setLayoutProperty?.('tpl-place-notes', name, value);
      for (const [name, value] of Object.entries(paint)) live.setPaintProperty?.('tpl-place-notes', name, value);
    }
    try { live.setLayoutProperty?.('tpl-place-notes', 'symbol-height-offset', PLACE_NOTE_LIFT_M); } catch { /* point symbols only */ }
    if (live.getLayer?.('tpl-place-notes')) {
      try { live.moveLayer?.('tpl-place-notes'); } catch { /* already above the road names */ }
    }
  } catch { /* the style is still settling */ }
}

type Mesh = {
  attributes: { POSITION: { value: Float32Array; size: number }; NORMAL: { value: Float32Array; size: number } };
  indices: { value: Uint16Array; size: number };
};

let poleMeshCache: Mesh | null = null;
function poleMesh(): Mesh {
  if (poleMeshCache) return poleMeshCache;
  const radius = 0.11;
  const height = 8;
  const sides = 5;
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i < sides; i++) {
    const angle = (i / sides) * Math.PI * 2;
    const x = Math.cos(angle) * radius;
    const y = Math.sin(angle) * radius;
    positions.push(x, y, 0, x, y, height);
    normals.push(Math.cos(angle), Math.sin(angle), 0, Math.cos(angle), Math.sin(angle), 0);
  }
  for (let i = 0; i < sides; i++) {
    const a = i * 2;
    const b = ((i + 1) % sides) * 2;
    indices.push(a, b, a + 1, b, b + 1, a + 1);
  }
  poleMeshCache = {
    attributes: {
      POSITION: { value: new Float32Array(positions), size: 3 },
      NORMAL: { value: new Float32Array(normals), size: 3 },
    },
    indices: { value: new Uint16Array(indices), size: 1 },
  };
  return poleMeshCache;
}

let crossarmMeshCache: Mesh | null = null;
function crossarmPoleMesh(): Mesh {
  if (crossarmMeshCache) return crossarmMeshCache;
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  const tri = (a: number[], b: number[], c: number[], n: number[]) => {
    const base = positions.length / 3;
    positions.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    normals.push(n[0], n[1], n[2], n[0], n[1], n[2], n[0], n[1], n[2]);
    indices.push(base, base + 1, base + 2);
  };
  const box = (cx: number, cy: number, cz: number, sx: number, sy: number, sz: number) => {
    const x0 = cx - sx / 2;
    const x1 = cx + sx / 2;
    const y0 = cy - sy / 2;
    const y1 = cy + sy / 2;
    const z0 = cz - sz / 2;
    const z1 = cz + sz / 2;
    const p = [
      [x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0],
      [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1],
    ];
    const faces: [number, number, number, number, number[]][] = [
      [0, 3, 2, 1, [0, 0, -1]],
      [4, 5, 6, 7, [0, 0, 1]],
      [0, 1, 5, 4, [0, -1, 0]],
      [3, 7, 6, 2, [0, 1, 0]],
      [0, 4, 7, 3, [-1, 0, 0]],
      [1, 2, 6, 5, [1, 0, 0]],
    ];
    for (const [a, b, c, d, n] of faces) {
      tri(p[a], p[b], p[c], n);
      tri(p[a], p[c], p[d], n);
    }
  };
  box(0, 0, POLE_NATIVE_M / 2, 0.28, 0.28, POLE_NATIVE_M);
  box(0, 0, POLE_NATIVE_M * 0.9, DISTRIBUTION_ARM_M * 2, 0.16, 0.22);
  crossarmMeshCache = {
    attributes: {
      POSITION: { value: new Float32Array(positions), size: 3 },
      NORMAL: { value: new Float32Array(normals), size: 3 },
    },
    indices: { value: new Uint16Array(indices), size: 1 },
  };
  return crossarmMeshCache;
}

type SeatedRibbon = {
  polygon: [number, number, number][];
  color: [number, number, number, number];
  ecology: 'waterway';
  name: string | null;
  source: string;
  sourceDate: string;
};

type SeatedPath = {
  path: [number, number, number][];
  width: number;
  color: [number, number, number, number];
  text?: string;
  ecology?: 'waterway' | 'wetland' | 'lake';
  name?: string | null;
  source?: string;
  sourceDate?: string | null;
};
type SeatedWater = {
  polygon: [number, number, number][][];
  ecology?: 'wetland' | 'lake';
  name?: string | null;
  source?: string;
  sourceDate?: string | null;
};
type SeatedLamp = { position: [number, number, number]; glow: [number, number, number, number]; near: boolean };
type SeatedPole = { position: [number, number, number]; scale: number; heading: number };

const WATER_LIFT_M = 0.35;
const POLE_NATIVE_M = 12;
const DISTRIBUTION_ARM_M = 1.8;

type RoadBlock = { ax: number; ay: number; bx: number; by: number; half: number; lat: number };

function roadBlocks(map: { getSource?: (id: string) => unknown; querySourceFeatures?: (source: string, options: { sourceLayer: string }) => { properties?: Record<string, unknown> | null; geometry?: { type?: string; coordinates?: unknown } }[] }): RoadBlock[] {
  if (!map.getSource?.('openmaptiles') || !map.querySourceFeatures) return [];
  const blocks: RoadBlock[] = [];
  let features: { properties?: Record<string, unknown> | null; geometry?: { type?: string; coordinates?: unknown } }[] = [];
  try {
    features = map.querySourceFeatures('openmaptiles', { sourceLayer: 'transportation' });
  } catch {
    return [];
  }
  const pushLine = (line: [number, number][], half: number) => {
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1];
      const b = line[i];
      blocks.push({ ax: a[0], ay: a[1], bx: b[0], by: b[1], half, lat: (a[1] + b[1]) / 2 });
    }
  };
  for (const feature of features) {
    const cls = String(feature.properties?.class ?? '');
    const street = roadWidthMeters(cls);
    const half = street != null ? street / 2 + 0.8 : (cls === 'path' || cls === 'footway' || cls === 'cycleway' || cls === 'pedestrian' ? 2.2 : 0);
    if (half <= 0) continue;
    const geom = feature.geometry;
    if (!geom) continue;
    if (geom.type === 'LineString' && Array.isArray(geom.coordinates)) pushLine(geom.coordinates as [number, number][], half);
    if (geom.type === 'MultiLineString' && Array.isArray(geom.coordinates)) {
      for (const line of geom.coordinates as [number, number][][]) pushLine(line, half);
    }
  }
  return blocks;
}

function blockIndex(blocks: RoadBlock[]): Map<string, RoadBlock[]> {
  const index = new Map<string, RoadBlock[]>();
  for (const block of blocks) {
    const minLng = Math.min(block.ax, block.bx);
    const maxLng = Math.max(block.ax, block.bx);
    const minLat = Math.min(block.ay, block.by);
    const maxLat = Math.max(block.ay, block.by);
    const padLng = 0.0004;
    const padLat = 0.0003;
    const x0 = Math.floor((minLng - padLng) / 0.002);
    const x1 = Math.floor((maxLng + padLng) / 0.002);
    const y0 = Math.floor((minLat - padLat) / 0.002);
    const y1 = Math.floor((maxLat + padLat) / 0.002);
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        const key = `${x}:${y}`;
        const list = index.get(key);
        if (list) list.push(block);
        else index.set(key, [block]);
      }
    }
  }
  return index;
}

function hitsRoad(lng: number, lat: number, index: Map<string, RoadBlock[]>): boolean {
  const list = index.get(`${Math.floor(lng / 0.002)}:${Math.floor(lat / 0.002)}`);
  if (!list) return false;
  for (const block of list) {
    const mx = 111320 * Math.cos(block.lat * Math.PI / 180);
    const my = 110540;
    const px = (lng - block.ax) * mx;
    const py = (lat - block.ay) * my;
    const bx = (block.bx - block.ax) * mx;
    const by = (block.by - block.ay) * my;
    const len2 = bx * bx + by * by;
    const t = len2 > 0 ? Math.max(0, Math.min(1, (px * bx + py * by) / len2)) : 0;
    const dx = px - bx * t;
    const dy = py - by * t;
    if (dx * dx + dy * dy <= block.half * block.half) return true;
  }
  return false;
}

/** Drop the stretch of creek that lies on a road or bridge deck. */
function clearRoadCrossings(path: [number, number, number][], blocks: RoadBlock[], index: Map<string, RoadBlock[]>): [number, number, number][][] {
  if (!blocks.length || path.length < 2) return [path];
  const dense: [number, number, number][] = [path[0]];
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1];
    const b = path[i];
    const mx = 111320 * Math.cos(((a[1] + b[1]) / 2) * Math.PI / 180);
    const dist = Math.hypot((b[0] - a[0]) * mx, (b[1] - a[1]) * 110540);
    const steps = Math.max(1, Math.ceil(dist / 3));
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      dense.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]);
    }
  }
  const runs: [number, number, number][][] = [];
  let run: [number, number, number][] = [];
  for (const point of dense) {
    if (hitsRoad(point[0], point[1], index)) {
      if (run.length >= 2) runs.push(run);
      run = [];
      continue;
    }
    run.push(point);
  }
  if (run.length >= 2) runs.push(run);
  return runs;
}

function seatPath(path: LngLat[], terrain: (lng: number, lat: number) => number | null, lift: number): [number, number, number][] | null {
  const cleaned = cleanLineElevations(
    path.map(([lng, lat]) => terrain(lng, lat)),
    160,
    path.map(([lng, lat]) => ({ lng, lat })),
  );
  const out: [number, number, number][] = [];
  for (let i = 0; i < path.length; i++) {
    const z = cleaned[i];
    if (z == null) continue;
    out.push([path[i][0], path[i][1], z + lift]);
  }
  return out.length >= 2 ? out : null;
}

let layerKey = '';
let layerCache: Layer[] = [];
let placeTries = 0;

const listeners = new Set<() => void>();

export function getPlaceDeckLayers(): Layer[] {
  return layerCache;
}

export function subscribePlaceDeckLayers(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

let transmissionLines = false;
const lineListeners = new Set<() => void>();

/** True while mapped Longmont catenary is in the deck, so the flat voltage stroke can step aside. */
export function placeLinesLive(): boolean {
  return transmissionLines;
}

export function subscribePlaceLines(listener: () => void): () => void {
  lineListeners.add(listener);
  return () => lineListeners.delete(listener);
}

function publish(next: Layer[]): void {
  layerCache = next;
  const conductors = next.find((layer) => layer.id === 'tpl-place-conductors');
  const data = (conductors?.props as { data?: unknown[] } | undefined)?.data;
  const structures = next.some((layer) => {
    const id = String(layer.id);
    if (!/tpl-place-(lattice|monopole|h-frame|tower-mark)/.test(id)) return false;
    const rows = (layer.props as { data?: unknown[] } | undefined)?.data;
    return Array.isArray(rows) && rows.length > 0;
  });
  const live = Array.isArray(data) && data.length > 0 && structures;
  const changed = live !== transmissionLines;
  transmissionLines = live;
  for (const listener of listeners) listener();
  if (changed) for (const listener of lineListeners) listener();
}

type YardMap = {
  getSource?: (id: string) => { setData?: (data: unknown) => void } | undefined;
  addSource?: (id: string, spec: unknown) => void;
  getLayer?: (id: string) => unknown;
  addLayer?: (layer: unknown, before?: string) => void;
  setPaintProperty?: (layer: string, name: string, value: unknown) => void;
};

function yardFeature(id: string, kind: string, height: number, ring: LngLat[]) {
  if (ring.length < 3) return null;
  const coords = ring.map(([lng, lat]) => [lng, lat]);
  const first = coords[0];
  const last = coords[coords.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) coords.push([first[0], first[1]]);
  return {
    type: 'Feature',
    properties: { id, kind, height },
    geometry: { type: 'Polygon', coordinates: [coords] },
  };
}

const BASEMAP_WATERWAYS = ['waterway', 'water-rivers', 'water-rivers-hit'] as const;
const basemapWaterPaint = new Map<string, unknown>();

/**
 * The draped creek ribbon replaces the basemap stroke. That stroke is not
 * seated with the channel, so it drifts off the bed and reads as a second line.
 * Opacity goes to 0 and the layer stays queryable for a creek click.
 */
function hideBasemapWaterways(map: { getLayer?: (id: string) => unknown; getPaintProperty?: (id: string, name: string) => unknown; setPaintProperty?: (id: string, name: string, value: unknown) => void }, hide: boolean): void {
  if (typeof map.getLayer !== 'function' || typeof map.setPaintProperty !== 'function') return;
  for (const id of BASEMAP_WATERWAYS) {
    if (!map.getLayer(id)) continue;
    const key = `${id}:line-opacity`;
    try {
      if (hide) {
        if (!basemapWaterPaint.has(key) && typeof map.getPaintProperty === 'function') {
          basemapWaterPaint.set(key, map.getPaintProperty(id, 'line-opacity'));
        }
        map.setPaintProperty(id, 'line-opacity', 0);
      } else if (basemapWaterPaint.has(key)) {
        map.setPaintProperty(id, 'line-opacity', basemapWaterPaint.get(key) ?? 1);
        basemapWaterPaint.delete(key);
      }
    } catch { /* the basemap layer is optional */ }
  }
}

function yardPaint(night: number): [string, string] {
  if (night >= 0.55) return ['#323c48', '#3c4856'];
  return ['#6a727c', '#8b939c'];
}

/** Mapped substation and plant footprints as MapLibre volumes. Deck pads were not reaching the local preview. */
function syncMappedYards(map: YardMap, extract: PlaceExtract | null, night = 1): void {
  if (typeof map.getSource !== 'function' || typeof map.addSource !== 'function' || typeof map.addLayer !== 'function' || typeof map.getLayer !== 'function') return;
  const [yardColor, subColor] = yardPaint(night);
  const features = extract ? [
    ...extract.substations.flatMap((sub) => {
      const feature = yardFeature(`sub-${sub.id}`, 'substation', 6, sub.geom);
      return feature ? [feature] : [];
    }),
    ...extract.utilities.flatMap((site) => {
      const feature = yardFeature(`yard-${site.id}`, 'yard', 8, site.geom);
      return feature ? [feature] : [];
    }),
  ] : [];
  const data = { type: 'FeatureCollection', features };
  const existing = map.getSource('tpl-place-yards');
  if (existing?.setData) existing.setData(data);
  else map.addSource('tpl-place-yards', { type: 'geojson', data });
  if (!map.getLayer('tpl-place-yard-volume')) {
    const anchor = map.getLayer('waterway') ? 'waterway' : map.getLayer('water') ? 'water' : undefined;
    map.addLayer({
      id: 'tpl-place-yard-volume',
      type: 'fill-extrusion',
      source: 'tpl-place-yards',
      paint: {
        'fill-extrusion-color': ['match', ['get', 'kind'], 'yard', yardColor, subColor],
        'fill-extrusion-height': ['get', 'height'],
        'fill-extrusion-opacity': 0.94,
      },
    }, anchor);
  } else if (typeof map.setPaintProperty === 'function') {
    map.setPaintProperty('tpl-place-yard-volume', 'fill-extrusion-color', ['match', ['get', 'kind'], 'yard', yardColor, subColor]);
  }
}

/** Lamps, local water, substations, and lines that have no mapped structures. */
export function syncPlaceLayers(map: { getBounds: () => { getWest: () => number; getSouth: () => number; getEast: () => number; getNorth: () => number }; getCenter: () => { lng: number; lat: number }; getZoom: () => number; getTerrain?: () => { exaggeration?: number } | null; queryTerrainElevation?: (lngLat: [number, number]) => number | null; getSource?: (id: string) => unknown; querySourceFeatures?: (source: string, options: { sourceLayer: string }) => { properties?: Record<string, unknown> | null; geometry?: { type?: string; coordinates?: unknown } }[]; getLayer?: (id: string) => unknown; getPaintProperty?: (id: string, name: string) => unknown; setPaintProperty?: (id: string, name: string, value: unknown) => void }, night: number | boolean = false): void {
  const bounds = map.getBounds();
  const bbox: BBox = { west: bounds.getWest(), south: bounds.getSouth(), east: bounds.getEast(), north: bounds.getNorth() };
  const place = placeHits(bbox);
  const depth = typeof night === 'boolean' ? (night ? 1 : 0) : night;
  if (!place) {
    if (layerCache.length) publish([]);
    syncPlaceNoteLayer(map, []);
    syncMappedYards(map as YardMap, null, depth);
    hideBasemapWaterways(map, false);
    return;
  }
  const zoom = map.getZoom();
  const exaggeration = map.getTerrain?.()?.exaggeration ?? 1;
  const water = waterBodyColor(depth);
  const key = `${place.id}|${waterClock(depth)}|${Math.round(zoom)}|${exaggeration.toFixed(2)}|${map.getCenter().lng.toFixed(2)}|${map.getCenter().lat.toFixed(2)}|read4|grid${drawnGridTowerRevision()}`;
  if (key === layerKey && layerCache.length) return;
  void loadPlace(place).then((extract) => {
    syncMappedYards(map as YardMap, extract, depth);
    const terrain = (lng: number, lat: number) => {
      const drawn = sampleDrawnTerrain(map as never, lng, lat);
      if (drawn != null && Number.isFinite(drawn)) return drawn;
      return sampleSeatingTerrain(map as never, lng, lat);
    };
    const center = map.getCenter();
    const lamps: SeatedLamp[] = [];
    for (const [lng, lat] of extract.lamps) {
      const z = terrain(lng, lat);
      if (z == null) continue;
      const far = zoom < 13 || haversineM([lng, lat], [center.lng, center.lat]) > 1600;
      const alpha = depth >= 0.35 ? (far ? 28 : 62) : far ? 36 : 0;
      lamps.push({
        position: [lng, lat, z + (far ? 2 : 8)],
        glow: [WARM[0], WARM[1], WARM[2], alpha],
        near: !far,
      });
    }
    // A close view only has DEM under the camera. Lamps outside that tile used to
    // cancel the whole place, including the towers that are in view.
    if (terrain(center.lng, center.lat) == null) {
      const wait = (globalThis as { setTimeout?: typeof setTimeout }).setTimeout;
      if (wait && placeTries < 48) {
        placeTries += 1;
        wait(() => {
          layerKey = '';
          syncPlaceLayers(map, night);
        }, 450);
      }
      return;
    }
    placeTries = 0;
    const waterLines: SeatedRibbon[] = [];
    const riparian: SeatedRibbon[] = [];
    for (const way of extract.waterWays) {
      // Densify before seating so the channel follows the bed instead of a
      // chord that the wide stroke then spikes across.
      const seated = seatPath(densifyLngLat(way.geom, 4), terrain, 0.22);
      if (!seated) continue;
      // Keep the bank above the mesh that is actually drawn. A cached seat can
      // sit under a nearby ridge and the depth test then cuts the ribbon into chunks.
      const path = seated.map((point) => {
        const ground = terrain(point[0], point[1]);
        if (ground == null || !Number.isFinite(ground)) return point;
        return [point[0], point[1], Math.max(point[2], ground + 0.22)] as [number, number, number];
      });
      const half = creekHalfWidths(way.waterway);
      const meta = {
        ecology: 'waterway' as const,
        name: way.name ?? null,
        source: extract.source,
        sourceDate: extract.date.slice(0, 10),
      };
      // Roads write depth and draw after this band, so the creek can stay
      // continuous under the deck instead of breaking into jagged runs.
      for (const polygon of creekQuads(path, half.bank, terrain, 0.28)) {
        riparian.push({
          polygon,
          color: depth >= 0.5 ? [24, 72, 48, 170] : [32, 86, 56, 150],
          ...meta,
        });
      }
      for (const polygon of creekQuads(path, half.channel, terrain, 0.34)) {
        waterLines.push({
          polygon,
          color: water.way,
          ...meta,
        });
      }
    }
    hideBasemapWaterways(map, riparian.length > 0 || waterLines.length > 0);
    const waterBodies: SeatedWater[] = [];
    for (const area of extract.waterAreas) {
      const rings = area.rings?.length ? area.rings : area.geom ? [area.geom] : [];
      for (const part of waterParts(rings)) {
        const outer = part[0];
        const step = Math.max(1, Math.floor((outer.length - 1) / 48));
        const samples: (number | null)[] = [];
        for (let i = 0; i < outer.length - 1; i += step) samples.push(terrain(outer[i][0], outer[i][1]));
        const shore = shorelineElevation(samples);
        if (shore == null) continue;
        const z = shore + WATER_LIFT_M;
        const wet = /wetland|marsh|swamp|bog/i.test(`${area.type} ${area.water ?? ''} ${area.name ?? ''}`);
        waterBodies.push({
          polygon: part.map((ring) => ring.map(([lng, lat]) => [lng, lat, z])),
          ecology: wet ? 'wetland' : 'lake',
          name: area.name ?? null,
          source: extract.source,
          sourceDate: extract.date.slice(0, 10),
        });
      }
    }
    const power = placePower(extract, null);
    const seatedAll = seatMappedStructures(power, terrain, [center.lng, center.lat]);
    // Grid towers already draw these mapped structures. A second mesh, outline,
    // and conductor on the same point reads as another set of towers.
    const structures = seatedAll.structures.filter((row) => !nearDrawnGridTower(row.position[0], row.position[1]));
    const uniqueStructures = structures.filter((row, index) => !structures.some((other, otherIndex) => {
      if (otherIndex >= index) return false;
      return haversineM([row.position[0], row.position[1]], [other.position[0], other.position[1]]) < 14;
    }));
    const wires = seatedAll.wires.filter((row) => {
      const start = row.path[0];
      const end = row.path[row.path.length - 1];
      if (!start || !end) return true;
      return !(nearDrawnGridTower(start[0], start[1], 40) && nearDrawnGridTower(end[0], end[1], 40));
    });
    const seatedStructures = { structures: uniqueStructures, wires, modeledIds: seatedAll.modeledIds };
    const distWires: SeatedPath[] = [];
    const distPoles: SeatedPole[] = [];
    const poleKey = new Set<string>();
    for (const span of power.spans) {
      if (!isDistributionSpan(span)) continue;
      const seated = seatConductor(span, terrain);
      if (!seated) continue;
      const color = voltageRgba(span.voltageKv, 230);
      for (const path of seated.phases) distWires.push({ path, width: 0.7, color });
      const ends: [LngLat, LngLat][] = [
        [span.path[0], span.path[span.path.length - 1]],
        [span.path[span.path.length - 1], span.path[0]],
      ];
      for (const [at, toward] of ends) {
        const key = `${at[0].toFixed(5)}|${at[1].toFixed(5)}`;
        if (poleKey.has(key)) continue;
        const tower = power.towers.find((item) => item.power === 'pole' && Math.abs(item.lng - at[0]) < 1e-5 && Math.abs(item.lat - at[1]) < 1e-5);
        if (!tower || seatedStructures.modeledIds.has(tower.id)) continue;
        const z = terrain(at[0], at[1]);
        if (z == null) continue;
        poleKey.add(key);
        distPoles.push({
          position: [at[0], at[1], z],
          scale: tower.heightM / POLE_NATIVE_M,
          heading: -bearingDeg(at, toward),
        });
      }
    }
    const unmapped: SeatedPath[] = [];
    const unmappedNotes: NoteRow[] = [];
    for (const line of power.unmapped) {
      // 69 kV and above with no mapped tower is an HIFLD gap, not a grey chord.
      // The voltage-colored fallback draws that span once the power tiles arrive.
      if (line.voltageKv != null && line.voltageKv >= 69) continue;
      const path = seatPath(line.path, terrain, 6);
      if (!path) continue;
      unmapped.push({ path, width: 1.4, color: line.voltageKv != null ? voltageRgba(line.voltageKv, 220) : UNMAPPED });
      if (zoom < UNMAPPED_MIN_ZOOM) continue;
      const at = path[0];
      unmappedNotes.push({ lng: at[0], lat: at[1], text: UNMAPPED_LABEL, kind: 'unmapped', sort: 1 });
    }
    const buried: SeatedPath[] = [];
    const notes: { position: [number, number, number]; text: string }[] = [];
    const noted = new Set<string>();
    for (const line of power.underground) {
      const path = seatPath(line.path, terrain, 0.8);
      if (!path) continue;
      buried.push({ path, width: 1.4, color: voltageRgba(line.voltageKv, 90) });
      if (zoom < 14) continue;
      const at = path[0];
      const cell = `${at[0].toFixed(2)}|${at[1].toFixed(2)}`;
      if (noted.has(cell)) continue;
      noted.add(cell);
      notes.push({ position: [at[0], at[1], at[2] + 14], text: NOTE });
    }
    const subLabels: NoteRow[] = [];
    for (const sub of extract.substations) {
      if (sub.geom.length < 1) continue;
      // The first vertex is often the corner a tower stands on. The north edge sits off that structure.
      const north = sub.geom.reduce((best, point) => (point[1] > best[1] ? point : best), sub.geom[0]);
      subLabels.push({
        lng: north[0],
        lat: north[1] + 280 / 110540,
        text: primaryName(sub.name) || 'Substation',
        kind: 'yard',
        sort: 3,
      });
    }
    const utilLabels: NoteRow[] = [];
    for (const site of extract.utilities) {
      const path = seatPath(site.geom, terrain, 1);
      if (!path) continue;
      const at = path[Math.floor(path.length / 2)];
      const kind = site.man_made === 'wastewater_plant' ? 'Wastewater plant' : 'Water works';
      utilLabels.push({ lng: at[0], lat: at[1], text: primaryName(site.name) || kind, kind: 'named', sort: 2 });
    }
    const planning: NoteRow[] = notes.map((row) => ({
      lng: row.position[0],
      lat: row.position[1],
      text: row.text,
      kind: 'named' as const,
      sort: 2,
    }));
    const labelRows = [...subLabels, ...utilLabels, ...planning, ...unmappedNotes]
      .filter((row) => row.text.length > 0)
      .sort((a, b) => b.sort - a.sort || haversineM([a.lng, a.lat], [center.lng, center.lat]) - haversineM([b.lng, b.lat], [center.lng, center.lat]));
    syncPlaceNoteLayer(map, screenPlaceLabels(map, selectPlaceLabels(labelRows, zoom)));
    const nearLamps = lamps.filter((lamp) => lamp.near);
    const structureLayers = (['lattice', 'monopole', 'h-frame'] as const).map((kind) => new ScenegraphLayer<SeatedStructure>({
      id: `tpl-place-${kind}`,
      data: seatedStructures.structures.filter((row) => row.model === kind),
      scenegraph: modelAsset(kind),
      pickable: false,
      _lighting: 'flat',
      sizeScale: 1,
      onError: (error: Error) => {
        console.warn(`[place] model ${kind}`, error);
      },
      getPosition: (row) => row.position,
      getScale: (row) => [row.scale, row.scale, row.scale] as [number, number, number],
      getColor: (row) => row.color,
      getOrientation: (row) => [0, row.heading, 0],
    }));
    const layers: Layer[] = [
      new PolygonLayer<SeatedRibbon>({
        id: 'tpl-place-riparian',
        data: riparian,
        pickable: true,
        filled: true,
        stroked: false,
        extruded: false,
        // The road surface is drawn after this band. Writing depth here would
        // keep the creek on top of the crossing.
        parameters: { depthCompare: 'less-equal', depthWriteEnabled: false },
        getPolygon: (row) => row.polygon,
        getFillColor: (row) => row.color,
      }),
      ...structureLayers,
      new PathLayer<{ path: [number, number, number][]; color: [number, number, number, number] }>({
        id: 'tpl-place-tower-mark',
        data: seatedStructures.structures.flatMap((row) => towerMarks(row).filter(markStaysLocal).map((path) => ({ path, color: row.color }))),
        pickable: false,
        billboard: true,
        widthUnits: 'pixels',
        widthMinPixels: 2.6,
        widthMaxPixels: 3.4,
        getPath: (row) => row.path,
        getColor: () => [168, 174, 182, 230],
        getWidth: 2.8,
      }),
      new PathLayer<SeatedPath>({
        id: 'tpl-place-conductors',
        data: seatedStructures.wires,
        billboard: true,
        pickable: true,
        widthUnits: 'meters',
        widthMinPixels: 2.4,
        widthMaxPixels: 4,
        getPath: (row) => row.path,
        getColor: (row) => row.color,
        getWidth: (row) => row.width,
      }),
      new PolygonLayer<SeatedWater>({
        id: 'tpl-place-water',
        data: waterBodies,
        extruded: false,
        filled: true,
        stroked: true,
        pickable: true,
        getPolygonOffset: () => [-3, -3],
        getPolygon: (row) => row.polygon,
        getFillColor: (row) => (row.ecology === 'wetland' ? (depth >= 0.5 ? [28, 108, 92, 230] : [36, 120, 104, 210]) : water.fill),
        getLineColor: water.edge,
        getLineWidth: 2.6,
        lineWidthUnits: 'pixels',
        lineWidthMinPixels: 1,
      }),
      new PolygonLayer<SeatedWater>({
        id: 'tpl-place-water-sheen',
        data: waterBodies,
        extruded: false,
        filled: true,
        stroked: false,
        pickable: false,
        getPolygonOffset: () => [-4, -4],
        getPolygon: (row) => row.polygon,
        getFillColor: water.sheen,
      }),
      new PathLayer<SeatedPath>({
        id: 'tpl-place-distribution',
        data: distWires,
        billboard: true,
        pickable: false,
        widthUnits: 'meters',
        widthMaxPixels: 2.5,
        getPath: (row) => row.path,
        getColor: (row) => row.color,
        getWidth: (row) => row.width,
      }),
      new SimpleMeshLayer<SeatedPole>({
        id: 'tpl-place-distribution-pole',
        data: distPoles,
        mesh: crossarmPoleMesh(),
        pickable: false,
        getPosition: (row) => row.position,
        getScale: (row) => [row.scale, row.scale, row.scale],
        getColor: WOOD,
        getOrientation: (row) => [0, row.heading, 0],
      }),
      new PolygonLayer<SeatedRibbon>({
        id: 'tpl-place-waterway',
        data: waterLines,
        pickable: true,
        filled: true,
        stroked: false,
        extruded: false,
        // The creek stays a ground ribbon under the deck. A stroke drifted off
        // the draped channel and read as a second waterway.
        parameters: { depthCompare: 'less-equal', depthWriteEnabled: false },
        getPolygon: (row) => row.polygon,
        getFillColor: (row) => row.color,
      }),
      // The deck pads lit as a black slab over the mapped yard. The MapLibre volume is the pad.
      new PathLayer<SeatedPath>({
        id: 'tpl-place-unmapped',
        data: unmapped,
        billboard: true,
        pickable: false,
        widthUnits: 'pixels',
        getPath: (row) => row.path,
        getColor: (row) => row.color,
        getWidth: 1.4,
      }),
      new PathLayer<SeatedPath>({
        id: 'tpl-place-underground',
        data: buried,
        billboard: true,
        pickable: false,
        widthUnits: 'pixels',
        getPath: (row) => row.path,
        getColor: (row) => row.color,
        getWidth: 1.4,
      }),
      new SimpleMeshLayer<SeatedLamp>({
        id: 'tpl-place-lamp-pole',
        data: nearLamps,
        mesh: poleMesh(),
        pickable: false,
        getPosition: (row) => [row.position[0], row.position[1], row.position[2] - 8],
        getColor: WOOD,
        getOrientation: [0, 0, 0],
      }),
    ];
    layerKey = key;
    publish(layers);
  }).catch((err) => {
    console.warn('[place] layers failed', err);
    const wait = (globalThis as { setTimeout?: typeof setTimeout }).setTimeout;
    if (wait && placeTries < 48) {
      placeTries += 1;
      wait(() => {
        layerKey = '';
        syncPlaceLayers(map, night);
      }, 450);
    }
  });
}
