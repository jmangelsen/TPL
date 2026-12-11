/**
 * One clash job: a PMTiles state, or all 25 data-center campuses.
 * Placement matches the renderer (placeStructurePad / seatConductor / gradePad).
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { open } from 'node:fs/promises';
import { PMTiles } from 'pmtiles';
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { feature as topoFeature } from 'topojson-client';
import { DC3D_CAMPUSES } from '../../data/dc3d/campuses';
import type { DcGeometryCampus } from '../dc3d/types';
import { resamplePolyline, type LngLat } from '../grid3d/geo';
import { GRID3D_TILE_ZOOM } from '../grid3d/tileSchema';
import {
  plantFromProps,
  solarFromProps,
  spanFromProps,
  structureFromProps,
  towerFromProps,
  turbineFromProps,
} from '../grid3d/tileCodec';
import type { PlantDraft, SpanDraft, TowerDraft } from '../grid3d/assemble';
import type { FootprintHit } from '../grid3d/structures';
import { structuresForPlant } from '../grid3d/structures';
import type { SolarArray, WindTurbine } from '../grid3d/usgs';
import { gradePad, pointInRing, squareFootprint, squareRing } from '../seating';
import { guardSpanClearance, seatConductor } from '../grid3d/conductors';
import { mergeColocatedTowers } from '../grid3d/towerMerge';
import { placeStructurePad, placeTurbinePad } from '../grid3d/placePad';
import { plantRgba } from '../grid3d/styleAdapter';
import { rankScore, loadThresholds } from './config';
import { CellIndex, ringBBox, type BBox } from './geometry';
import { TerrariumDem, tileOf } from './dem';
import {
  assetOverlapClash,
  clearanceClashes,
  lineVolumeClashes,
  planCrossClashes,
  structureOverlapClash,
  terrainClashes,
  towerFootprintClash,
  towerOverlapClash,
  towerWaterClash,
  type Volume,
  type WireSample,
} from './detect';
import type { Clash, ClashThresholds } from './types';

const STATE_NAMES: Record<string, string> = {
  CO: 'Colorado', TX: 'Texas', TN: 'Tennessee', MS: 'Mississippi', VA: 'Virginia', OH: 'Ohio',
  IN: 'Indiana', GA: 'Georgia', WI: 'Wisconsin', OK: 'Oklahoma', NE: 'Nebraska', IA: 'Iowa',
  NY: 'New York', AZ: 'Arizona', OR: 'Oregon',
};

const OMT = 'https://tiles.openfreemap.org/planet/20261122_124456_pt';
const ROAD_CLASS = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential']);
const SAVE_CAP = 4000;

export type ClashReport = {
  state: string;
  generated: string;
  counts: Record<string, number>;
  total: number;
  saved: number;
  notes: string[];
  clashes: Clash[];
};

type StateShape = { code: string; rings: LngLat[][]; bbox: BBox };

export async function runClashJob(opts: { root: string; state?: string; campuses?: boolean }): Promise<ClashReport> {
  const cfg = loadThresholds();
  const dem = new TerrariumDem();
  const notes: string[] = [];
  if (opts.campuses) return runCampuses(opts.root, cfg, dem, notes);
  const code = (opts.state || '').toUpperCase();
  if (!STATE_NAMES[code]) throw new Error(`unknown state ${opts.state}`);
  return runOneState(opts.root, code, cfg, dem, notes);
}

async function runOneState(root: string, code: string, cfg: ClashThresholds, dem: TerrariumDem, notes: string[]): Promise<ClashReport> {
  const started = Date.now();
  const shape = loadStateShape(code);
  console.log(`[clash] ${code} loading grid tiles`);
  const grid = await loadGrid(path.join(root, 'public/tiles/grid3d/grid3d.pmtiles'), shape);
  console.log(`[clash] ${code} towers ${grid.towers.length} spans ${grid.spans.length} plants ${grid.plants.length} turbines ${grid.turbines.length} solar ${grid.solar.length}`);
  const campuses = loadCampusGeometry(root).filter((campus) => DC3D_CAMPUSES.find((row) => row.id === campus.id)?.state === code);
  const bag = new Bag();
  const volumes: Volume[] = [];
  const terrain = (lng: number, lat: number) => dem.sample(lng, lat);

  for (const plant of grid.plants) {
    const pts: [number, number][] = [];
    for (const ring of plant.rings) for (const pair of ring) pts.push(pair);
    for (const hit of plant.structures || []) for (const pair of hit.ring) pts.push(pair);
    await dem.prefetchPoints(pts, 12);
    const structures = structuresForPlant({
      id: plant.id,
      tech: plant.tech,
      centroid: plant.centroid,
      rings: plant.rings,
      widthM: plant.widthM,
      depthM: plant.depthM,
    }, plant.structures || []);
    const seatedRings: { id: string; ring: LngLat[]; role: string }[] = [];
    for (const structure of structures) {
      const seated = placeStructurePad(structure, terrain, [180, 180, 180, 255]);
      if (!seated) continue;
      const ring = seated.padRing && seated.padRing.length >= 4 ? seated.padRing : structure.ring;
      const bottom = seated.skirt ? seated.z - seated.skirt.height : seated.z;
      bag.add(terrainClashes({
        id: structure.id,
        kind: structure.role,
        ring,
        floorZ: seated.z,
        skirtBottom: bottom,
        terrain,
        state: code,
        cfg,
      }));
      const volume: Volume = {
        id: structure.id,
        kind: structure.role === 'switch' ? 'substation' : `plant-${structure.role}`,
        ring,
        floorZ: bottom,
        roofZ: seated.z + structure.heightM,
        substation: structure.role === 'switch',
      };
      volumes.push(volume);
      seatedRings.push({ id: structure.id, ring, role: structure.role });
    }
    pairOverlaps(seatedRings, code, cfg, bag);
  }

  for (const campus of campuses) {
    const pts: [number, number][] = [];
    for (const building of campus.buildings) for (const pair of building.ring) pts.push(pair);
    if (campus.substation) pts.push([campus.substation.lng, campus.substation.lat]);
    await dem.prefetchPoints(pts, 12);
    seatCampus(campus, code, terrain, cfg, bag, volumes);
  }

  await seatTurbines(grid.turbines, dem, code, cfg, bag);

  const water = loadWater(root, shape.bbox);
  const merged = mergeColocatedTowers(grid.towers, grid.spans, cfg.towerOverlapM);
  const guarded = await liftSpans(merged.spans, dem, code);
  const seated = mergeColocatedTowers([...merged.towers, ...guarded.towers], guarded.spans, cfg.towerOverlapM);
  console.log(`[clash] ${code} towers merged ${merged.merged}+${seated.merged} ridge ${guarded.towers.length} spans ${seated.spans.length}`);
  checkTowers(seated.towers, volumes, water, code, cfg, bag);
  await checkSpans(seated.spans, volumes, dem, code, cfg, bag);

  const context = await loadContext(grid, campuses, notes);
  checkAssets(grid.turbines, grid.solar, context, code, cfg, bag);
  const hifld = loadStateHifld(root, shape);
  const volumeIndex = new CellIndex<Volume>(0.05, (volume) => ringBBox(volume.ring));
  for (const volume of volumes) volumeIndex.add(volume);
  console.log(`[clash] ${code} HIFLD lines ${hifld.length}`);
  for (const line of hifld) {
    const near = volumesNear(line.path, volumes, volumeIndex);
    if (near.length) bag.add(planCrossClashes({ id: line.id, path: line.path, volumes: near, state: code, cfg }));
  }

  console.log(`[clash] ${code} done in ${((Date.now() - started) / 1000).toFixed(1)}s dem tiles ${dem.fetched} total ${bag.total}`);
  return bag.report(code, notes);
}

async function runCampuses(root: string, cfg: ClashThresholds, dem: TerrariumDem, notes: string[]): Promise<ClashReport> {
  const geometry = loadCampusGeometry(root);
  const byId = new Map(geometry.map((campus) => [campus.id, campus]));
  const bag = new Bag();
  const volumes: Volume[] = [];
  const terrain = (lng: number, lat: number) => dem.sample(lng, lat);
  const points: [number, number][] = [];
  for (const campus of geometry) {
    for (const building of campus.buildings) for (const pair of building.ring) points.push(pair);
    if (campus.substation) points.push([campus.substation.lng, campus.substation.lat]);
    for (const pair of campus.tie?.path || []) points.push(pair);
  }
  await dem.prefetchPoints(points);
  for (const meta of DC3D_CAMPUSES) {
    const campus = byId.get(meta.id);
    if (!campus) {
      notes.push(`${meta.id} has no geometry`);
      continue;
    }
    seatCampus(campus, meta.state, terrain, cfg, bag, volumes);
  }
  pairOverlaps(volumes.map((volume) => ({ id: volume.id, ring: volume.ring, role: volume.kind })), 'US', cfg, bag);
  const lines = await hifldNear(root, points, notes);
  for (const line of lines) {
    const near = volumesNear(line.path, volumes);
    if (near.length) bag.add(planCrossClashes({ id: line.id, path: line.path, volumes: near, state: 'US', cfg }));
  }
  notes.push('Campus job checks terrain, structure overlap, and nearby HIFLD centerlines. Tower spans are in the state reports.');
  return bag.report('campuses', notes);
}

function seatCampus(
  campus: DcGeometryCampus,
  state: string,
  terrain: (lng: number, lat: number) => number | null,
  cfg: ClashThresholds,
  bag: Bag,
  volumes: Volume[],
): void {
  const rings: { id: string; ring: LngLat[]; role: string }[] = [];
  for (const building of campus.buildings) {
    if (building.ring.length < 4) continue;
    const pad = gradePad(building.ring, terrain, 10, 0);
    if (!pad) continue;
    bag.add(terrainClashes({
      id: `${campus.id}:${building.osm}`,
      kind: 'campus-building',
      ring: building.ring,
      floorZ: pad.floorZ,
      skirtBottom: pad.skirtBottom,
      terrain,
      state,
      cfg,
    }));
    volumes.push({
      id: `${campus.id}:${building.osm}`,
      kind: 'campus-building',
      ring: building.ring,
      floorZ: pad.skirtBottom,
      roofZ: pad.floorZ + building.heightM,
    });
    rings.push({ id: `${campus.id}:${building.osm}`, ring: building.ring, role: 'building' });
  }
  const sub = campus.substation;
  const subRing = sub?.ring && sub.ring.length >= 4 ? sub.ring : sub ? squareRing(sub.lng, sub.lat, 28) : null;
  if (sub && subRing) {
    const pad = gradePad(subRing, terrain, 10, 0);
    if (pad) {
      volumes.push({
        id: `${campus.id}:sub`,
        kind: 'campus-substation',
        ring: subRing,
        floorZ: pad.skirtBottom,
        roofZ: pad.floorZ + 0.55,
        substation: true,
      });
      bag.add(terrainClashes({
        id: `${campus.id}:sub`, kind: 'campus-substation', ring: subRing, floorZ: pad.floorZ, skirtBottom: pad.skirtBottom, terrain, state, cfg,
      }));
    }
  }
  const tie = campus.tie?.path;
  if (tie && tie.length >= 2 && campus.tie && campus.tie.status !== 'unmapped') {
    const samples: WireSample[] = [];
    for (const [lng, lat] of tie) {
      const ground = terrain(lng, lat);
      if (ground == null) continue;
      // The renderer uses seatOnTerrain(...) ?? 0, so a missed sample is drawn at sea level.
      const z = ground + 1.2;
      samples.push({ lng, lat, z, ground });
    }
    bag.add(clearanceClashes({ id: `${campus.id}:tie`, samples, state, cfg, kind: 'campus tie' }));
  }
  pairOverlaps(rings, state, cfg, bag);
}

function checkTowers(
  towers: TowerDraft[],
  volumes: Volume[],
  water: { lakes: LngLat[][]; rivers: LngLat[][] },
  state: string,
  cfg: ClashThresholds,
  bag: Bag,
): void {
  const volumeIndex = new CellIndex<Volume>(0.05, (volume) => ringBBox(volume.ring));
  for (const volume of volumes) volumeIndex.add(volume);
  const lakeIndex = new CellIndex<LngLat[]>(0.2, ringBBox);
  for (const lake of water.lakes) lakeIndex.add(lake);
  const riverIndex = new CellIndex<LngLat[]>(0.05, (line) => ringBBox(line));
  for (const river of water.rivers) riverIndex.add(river);
  const towersOnly = towers.filter((tower) => tower.power === 'tower');
  const overlap = new CellIndex<TowerDraft>(0.0004, (tower) => ({ west: tower.lng, east: tower.lng, south: tower.lat, north: tower.lat }));
  for (const tower of towersOnly) overlap.add(tower);
  const seenPairs = new Set<string>();
  for (const tower of towersOnly) {
    const box = { west: tower.lng, east: tower.lng, south: tower.lat, north: tower.lat };
    const hit = towerFootprintClash({
      id: tower.id, lng: tower.lng, lat: tower.lat, volumes: volumeIndex.query(pad(box, 0.01)), state, cfg,
    });
    if (hit) bag.add([hit]);
    const lakes = lakeIndex.query(pad(box, 0.05));
    const rivers = riverIndex.query(pad(box, 0.02));
    const wet = towerWaterClash({ id: tower.id, lng: tower.lng, lat: tower.lat, water: lakes, rivers, riverM: 18, state, cfg });
    if (wet) bag.add([wet]);
    const neighbors = overlap.query(pad(box, 0.0004));
    for (const other of neighbors) {
      if (other.id <= tower.id) continue;
      const key = `${tower.id}|${other.id}`;
      if (seenPairs.has(key)) continue;
      seenPairs.add(key);
      const clash = towerOverlapClash({ a: tower, b: other, state, cfg });
      if (clash) bag.add([clash]);
    }
  }
}

async function liftSpans(spans: SpanDraft[], dem: TerrariumDem, state: string): Promise<{ spans: SpanDraft[]; towers: TowerDraft[] }> {
  const groups = new Map<string, SpanDraft[]>();
  for (const span of spans) {
    const mid = span.path[Math.floor(span.path.length / 2)] || span.path[0];
    if (!mid) continue;
    const tile = tileOf(mid[0], mid[1], 12);
    const key = `${tile.x}:${tile.y}`;
    const list = groups.get(key);
    if (list) list.push(span);
    else groups.set(key, [span]);
  }
  const outSpans: SpanDraft[] = [];
  const towers: TowerDraft[] = [];
  let done = 0;
  for (const group of groups.values()) {
    const points: [number, number][] = [];
    for (const span of group) {
      for (const pair of span.path) points.push(pair);
      for (const pair of resamplePolyline(span.path, 30, 8, 48)) points.push(pair);
    }
    await dem.prefetchPoints(points, 20);
    const terrain = (lng: number, lat: number) => dem.sample(lng, lat);
    for (const span of group) {
      const piece = guardSpanClearance(span, terrain);
      outSpans.push(...piece.spans);
      towers.push(...piece.towers);
    }
    done += group.length;
    if (done % 20000 < group.length) console.log(`[clash] ${state} ridge spans ${done}/${spans.length}`);
  }
  return { spans: outSpans, towers };
}

async function checkSpans(
  spans: SpanDraft[],
  volumes: Volume[],
  dem: TerrariumDem,
  state: string,
  cfg: ClashThresholds,
  bag: Bag,
): Promise<void> {
  const volumeIndex = new CellIndex<Volume>(0.05, (volume) => ringBBox(volume.ring));
  for (const volume of volumes) volumeIndex.add(volume);
  const groups = new Map<string, SpanDraft[]>();
  for (const span of spans) {
    const mid = span.path[Math.floor(span.path.length / 2)] || span.path[0];
    if (!mid) continue;
    const tile = tileOf(mid[0], mid[1], 12);
    const key = `${tile.x}:${tile.y}`;
    const list = groups.get(key);
    if (list) list.push(span);
    else groups.set(key, [span]);
  }
  let done = 0;
  for (const group of groups.values()) {
    const points: [number, number][] = [];
    for (const span of group) for (const pair of span.path) points.push(pair);
    await dem.prefetchPoints(points, 20);
    const terrain = (lng: number, lat: number) => dem.sample(lng, lat);
    for (const span of group) {
      const built = seatConductor(span, terrain);
      if (!built) continue;
      const samples = probe(built.centerPath, terrain);
      bag.add(clearanceClashes({ id: span.id, samples, state, cfg }));
      const near = volumesNear(span.path, volumes, volumeIndex);
      if (near.length) bag.add(lineVolumeClashes({ id: span.id, samples, volumes: near, state, cfg }));
    }
    done += group.length;
    if (done % 20000 < group.length) console.log(`[clash] ${state} spans ${done}/${spans.length}`);
  }
}

function checkAssets(
  turbines: WindTurbine[],
  solar: SolarArray[],
  context: Context,
  state: string,
  cfg: ClashThresholds,
  bag: Bag,
): void {
  for (const turbine of turbines) {
    const side = Math.max(20, turbine.rotorDiameterM ?? 20);
    const ring = squareFootprint(turbine.lng, turbine.lat, side);
    const buildings = context.buildings.filter((building) => boxesTouch(ringBBox(ring), ringBBox(building.ring), 0.01));
    const roads = context.roads.filter((road) => boxesTouch(ringBBox(ring), ringBBox(road.path), 0.01));
    bag.add(assetOverlapClash({ id: turbine.id, kind: 'turbine', ring, buildings, roads, state, cfg }));
  }
  for (const array of solar) {
    const ring = array.rings.find((item) => item.length >= 4);
    if (!ring) continue;
    const buildings = context.buildings.filter((building) => boxesTouch(ringBBox(ring), ringBBox(building.ring), 0.002));
    const roads = context.roads.filter((road) => boxesTouch(ringBBox(ring), ringBBox(road.path), 0.002));
    bag.add(assetOverlapClash({ id: array.id, kind: 'solar', ring, buildings, roads, state, cfg }));
  }
}

function pairOverlaps(items: { id: string; ring: LngLat[]; role: string }[], state: string, cfg: ClashThresholds, bag: Bag): void {
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      if (!boxesTouch(ringBBox(items[i].ring), ringBBox(items[j].ring), 0)) continue;
      const mid = items[i].ring[0] || [0, 0];
      const clash = structureOverlapClash({
        a: { id: items[i].id, ring: items[i].ring, lat: mid[1], lon: mid[0] },
        b: { id: items[j].id, ring: items[j].ring },
        state,
        cfg,
      });
      if (clash) bag.add([clash]);
    }
  }
}

type Context = {
  buildings: { id: string; ring: LngLat[] }[];
  roads: { id: string; path: LngLat[] }[];
  hifld: { id: string; path: LngLat[] }[];
};

async function seatTurbines(
  turbines: WindTurbine[],
  dem: TerrariumDem,
  state: string,
  cfg: ClashThresholds,
  bag: Bag,
): Promise<void> {
  const groups = new Map<string, WindTurbine[]>();
  for (const turbine of turbines) {
    const tile = tileOf(turbine.lng, turbine.lat, 12);
    const key = `${tile.x}:${tile.y}`;
    const list = groups.get(key);
    if (list) list.push(turbine);
    else groups.set(key, [turbine]);
  }
  const terrain = (lng: number, lat: number) => dem.sample(lng, lat);
  for (const group of groups.values()) {
    await dem.prefetchPoints(group.map((turbine) => [turbine.lng, turbine.lat]), 16);
    for (const turbine of group) {
      const seated = placeTurbinePad(turbine.lng, turbine.lat, terrain, plantRgba('Wind'));
      if (!seated) continue;
      const ring = seated.padRing ?? squareFootprint(turbine.lng, turbine.lat, Math.max(20, turbine.rotorDiameterM ?? 20));
      const bottom = seated.skirt ? seated.z - seated.skirt.height : seated.z;
      bag.add(terrainClashes({
        id: turbine.id, kind: 'turbine', ring, floorZ: seated.z, skirtBottom: bottom, terrain, state, cfg,
      }));
    }
  }
}

function loadStateHifld(root: string, shape: StateShape): { id: string; path: LngLat[] }[] {
  const lines: { id: string; path: LngLat[] }[] = [];
  const seen = new Set<string>();
  for (const tile of tilesFor(shape.bbox, 9)) {
    const file = path.join(root, 'public/tiles/power/9', String(tile.x), `${tile.y}.pbf`);
    if (!existsSync(file)) continue;
    const decoded = new VectorTile(new PbfReader(readFileSync(file)));
    take(decoded, 'transmission', tile, seen, (feature) => {
      const line = lineOf(feature.geometry);
      if (line.length < 2 || !line.some((point) => inShape(point[0], point[1], shape))) return;
      lines.push({ id: `hifld:${feature.properties.OBJECTID || lines.length}`, path: line });
    });
  }
  return lines;
}

async function loadContext(
  grid: GridBundle,
  campuses: DcGeometryCampus[],
  notes: string[],
): Promise<Context> {
  const wanted: [number, number][] = [];
  for (const campus of campuses) wanted.push([campus.buildings[0]?.ring[0]?.[0] ?? 0, campus.buildings[0]?.ring[0]?.[1] ?? 0]);
  for (const plant of grid.plants) wanted.push(plant.centroid);
  for (const array of grid.solar) wanted.push([array.lng, array.lat]);
  for (const turbine of grid.turbines) wanted.push([turbine.lng, turbine.lat]);
  const tiles = uniqueTiles(wanted.filter((pair) => pair[0] !== 0 || pair[1] !== 0), 14, 140);
  const buildings: Context['buildings'] = [];
  const roads: Context['roads'] = [];
  let failed = 0;
  for (let i = 0; i < tiles.length; i += 8) {
    const slice = tiles.slice(i, i + 8);
    await Promise.all(slice.map(async (tile) => {
      try {
        const response = await fetch(`${OMT}/${tile.z}/${tile.x}/${tile.y}.pbf`);
        if (!response.ok) {
          failed += 1;
          return;
        }
        const decoded = new VectorTile(new PbfReader(new Uint8Array(await response.arrayBuffer())));
        takeLines(decoded, 'building', tile, (feature) => {
          const rings = ringsOf(feature.geometry);
          const ring = rings[0];
          if (!ring || ring.length < 4) return;
          const id = String(feature.properties.osm_id || feature.properties.id || buildings.length);
          buildings.push({ id: `omt:${id}`, ring });
        });
        takeLines(decoded, 'transportation', tile, (feature) => {
          const klass = String(feature.properties.class || '');
          if (!ROAD_CLASS.has(klass)) return;
          const path = lineOf(feature.geometry);
          if (path.length < 2) return;
          roads.push({ id: `road:${feature.properties.osm_id || roads.length}`, path });
        });
      } catch {
        failed += 1;
      }
    }));
  }
  if (!tiles.length || failed === tiles.length) notes.push('OpenMapTiles buildings and roads were unavailable, so turbine and solar overlap against OSM was skipped.');
  else if (failed) notes.push(`OpenMapTiles: ${failed} of ${tiles.length} tiles failed. Building and road checks cover the tiles that loaded.`);
  else notes.push(`OpenMapTiles: ${tiles.length} tiles, ${buildings.length} buildings, ${roads.length} roads near campuses, plants, solar, and turbines.`);
  return { buildings, roads, hifld: [] };
}

function probe(path: [number, number, number][], terrain: (lng: number, lat: number) => number | null): WireSample[] {
  const out: WireSample[] = [];
  for (let i = 0; i < path.length; i++) {
    const [lng, lat, z] = path[i];
    const ground = terrain(lng, lat);
    if (ground != null) out.push({ lng, lat, z, ground });
    const next = path[i + 1];
    if (!next) continue;
    const lng2 = (lng + next[0]) / 2;
    const lat2 = (lat + next[1]) / 2;
    const g2 = terrain(lng2, lat2);
    if (g2 != null) out.push({ lng: lng2, lat: lat2, z: (z + next[2]) / 2, ground: g2 });
  }
  return out;
}

function volumesNear(path: LngLat[], volumes: Volume[], index?: CellIndex<Volume>): Volume[] {
  const box = ringBBox(path);
  const list = index ? index.query(pad(box, 0.01)) : volumes;
  return list.filter((volume) => boxesTouch(box, ringBBox(volume.ring), 0.002) || path.some((point) => segmentTouches(point, volume)));
}

function segmentTouches(point: LngLat, volume: Volume): boolean {
  return pointInRing(point[0], point[1], volume.ring);
}

function pad(box: BBox, amount: number): BBox {
  return { west: box.west - amount, south: box.south - amount, east: box.east + amount, north: box.north + amount };
}

function boxesTouch(a: BBox, b: BBox, extra: number): boolean {
  return a.west - extra <= b.east && a.east + extra >= b.west && a.south - extra <= b.north && a.north + extra >= b.south;
}

class Bag {
  counts: Record<string, number> = {};
  items: Clash[] = [];
  total = 0;

  add(list: Clash[]): void {
    for (const clash of list) {
      this.total += 1;
      this.counts[clash.type] = (this.counts[clash.type] || 0) + 1;
      this.items.push(clash);
    }
    if (this.items.length > SAVE_CAP * 3) this.trim();
  }

  trim(): void {
    this.items.sort((a, b) => rankScore(b.severity, b.magnitudeM) - rankScore(a.severity, a.magnitudeM));
    this.items.length = Math.min(this.items.length, SAVE_CAP);
  }

  report(state: string, notes: string[]): ClashReport {
    this.trim();
    return {
      state,
      generated: new Date().toISOString(),
      counts: this.counts,
      total: this.total,
      saved: this.items.length,
      notes,
      clashes: this.items,
    };
  }
}

type GridBundle = {
  towers: TowerDraft[];
  spans: SpanDraft[];
  plants: PlantDraft[];
  turbines: WindTurbine[];
  solar: SolarArray[];
};

async function loadGrid(file: string, shape: StateShape): Promise<GridBundle> {
  const fh = await open(file, 'r');
  const source = {
    getKey: () => file,
    getBytes: async (offset: number, length: number) => {
      const buf = Buffer.alloc(length);
      await fh.read(buf, 0, length, offset);
      return { data: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) };
    },
  };
  const tiles = new PMTiles(source);
  const header = await tiles.getHeader();
  const z = Math.min(GRID3D_TILE_ZOOM, header.maxZoom);
  const coords = tilesFor(shape.bbox, z);
  const bundle: GridBundle = { towers: [], spans: [], plants: [], turbines: [], solar: [] };
  const footprints: FootprintHit[] = [];
  const seen = new Set<string>();
  const inside = (lng: number, lat: number) => inShape(lng, lat, shape);
  for (let i = 0; i < coords.length; i++) {
    const coord = coords[i];
    const response = await tiles.getZxy(coord.z, coord.x, coord.y);
    if (i % 400 === 0) console.log(`[clash] ${shape.code} tiles ${i}/${coords.length}`);
    if (!response?.data) continue;
    const tile = new VectorTile(new PbfReader(response.data));
    take(tile, 'towers', coord, seen, (feature) => {
      const point = feature.geometry.type === 'Point' ? feature.geometry.coordinates as number[] : null;
      if (!point || !inside(point[0], point[1])) return;
      const row = towerFromProps(feature.properties, point[0], point[1]);
      if (row) bundle.towers.push(row);
    });
    take(tile, 'spans', coord, seen, (feature) => {
      const line = lineOf(feature.geometry);
      const mid = line[Math.floor(line.length / 2)];
      if (!mid || !inside(mid[0], mid[1])) return;
      const row = spanFromProps(feature.properties, line);
      if (row) bundle.spans.push(row);
    });
    take(tile, 'plants', coord, seen, (feature) => {
      const rings = ringsOf(feature.geometry);
      const row = plantFromProps(feature.properties, rings);
      if (row && inside(row.centroid[0], row.centroid[1])) bundle.plants.push(row);
    });
    take(tile, 'structures', coord, seen, (feature) => {
      const rings = ringsOf(feature.geometry);
      const row = structureFromProps(feature.properties, rings[0] || []);
      if (row && inside(row.lng, row.lat)) footprints.push(row);
    });
    take(tile, 'turbines', coord, seen, (feature) => {
      const point = feature.geometry.type === 'Point' ? feature.geometry.coordinates as number[] : null;
      if (!point || !inside(point[0], point[1])) return;
      const row = turbineFromProps(feature.properties, point[0], point[1]);
      if (row) bundle.turbines.push(row);
    });
    take(tile, 'solar', coord, seen, (feature) => {
      const rings = ringsOf(feature.geometry);
      const row = solarFromProps(feature.properties, rings);
      if (row && inside(row.lng, row.lat)) bundle.solar.push(row);
    });
  }
  await fh.close();
  const byPlant = new Map<string, FootprintHit[]>();
  for (const hit of footprints) {
    if (!hit.plantId) continue;
    const list = byPlant.get(hit.plantId) || [];
    list.push(hit);
    byPlant.set(hit.plantId, list);
  }
  for (const plant of bundle.plants) {
    const rows = byPlant.get(plant.id);
    if (rows?.length) plant.structures = rows;
  }
  return bundle;
}

async function hifldNear(root: string, points: [number, number][], notes: string[]): Promise<{ id: string; path: LngLat[] }[]> {
  const tiles = uniqueTiles(points, 9, 80);
  const lines: { id: string; path: LngLat[] }[] = [];
  const seen = new Set<string>();
  for (const tile of tiles) {
    const file = path.join(root, 'public/tiles/power/9', String(tile.x), `${tile.y}.pbf`);
    if (!existsSync(file)) continue;
    const decoded = new VectorTile(new PbfReader(readFileSync(file)));
    take(decoded, 'transmission', tile, seen, (feature) => {
      const line = lineOf(feature.geometry);
      if (line.length < 2) return;
      const id = String(feature.properties.OBJECTID || feature.properties.id || lines.length);
      lines.push({ id: `hifld:${id}`, path: line });
    });
  }
  if (!lines.length) notes.push('No HIFLD tiles overlapped the campus set.');
  return lines;
}

function loadCampusGeometry(root: string): DcGeometryCampus[] {
  const file = path.join(root, 'public/data/dc3d/geometry.json');
  return JSON.parse(readFileSync(file, 'utf8')) as DcGeometryCampus[];
}

function loadStateShape(code: string): StateShape {
  const name = STATE_NAMES[code];
  const topo = readStateAtlas();
  const collection = topoFeature(topo as never, topo.objects.states as never) as {
    features: { properties: { name: string }; geometry: { type: string; coordinates: number[][][] | number[][][][] } }[];
  };
  const item = collection.features.find((feature) => feature.properties.name === name);
  if (!item) throw new Error(`no polygon for ${name}`);
  const polys = item.geometry.type === 'Polygon'
    ? [item.geometry.coordinates as number[][][]]
    : item.geometry.coordinates as number[][][][];
  const rings = polys.map((poly) => (poly[0] || []).map((pair) => [pair[0], pair[1]] as LngLat));
  let west = 180;
  let east = -180;
  let south = 90;
  let north = -90;
  for (const ring of rings) {
    for (const [lng, lat] of ring) {
      west = Math.min(west, lng);
      east = Math.max(east, lng);
      south = Math.min(south, lat);
      north = Math.max(north, lat);
    }
  }
  return { code, rings, bbox: { west, south, east, north } };
}

function readStateAtlas(): { objects: { states: object } } {
  const dir = '/tmp/tpl-clash';
  const file = path.join(dir, 'states-10m.json');
  mkdirSync(dir, { recursive: true });
  const parse = () => JSON.parse(readFileSync(file, 'utf8')) as { objects: { states: object } };
  if (existsSync(file)) {
    try { return parse(); } catch { /* a parallel job can leave a partial download */ }
  }
  const tmp = `${file}.${process.pid}.tmp`;
  const result = spawnSync('curl', ['-fsSL', '-o', tmp, 'https://cdn.jsdelivr.net/npm/us-atlas@3/states-10m.json'], { stdio: 'inherit' });
  if (result.status !== 0) throw new Error('could not download state polygons');
  const text = readFileSync(tmp, 'utf8');
  const topo = JSON.parse(text) as { objects: { states: object } };
  writeFileSync(file, text);
  return topo;
}

function inShape(lng: number, lat: number, shape: StateShape): boolean {
  const box = shape.bbox;
  if (lng < box.west || lng > box.east || lat < box.south || lat > box.north) return false;
  return shape.rings.some((ring) => pointInRing(lng, lat, ring));
}

function loadWater(root: string, bbox: BBox): { lakes: LngLat[][]; rivers: LngLat[][] } {
  const lakes = readGeo(path.join(root, 'public/data/water/ne_lakes_na.geojson'), bbox, true);
  const rivers = readGeo(path.join(root, 'public/data/water/ne_rivers_na.geojson'), bbox, false);
  return { lakes, rivers };
}

function readGeo(file: string, bbox: BBox, polygons: boolean): LngLat[][] {
  if (!existsSync(file)) return [];
  const data = JSON.parse(readFileSync(file, 'utf8')) as {
    features?: { geometry?: { type?: string; coordinates?: unknown } }[];
  };
  const out: LngLat[][] = [];
  for (const feature of data.features || []) {
    const type = feature.geometry?.type;
    const coords = feature.geometry?.coordinates;
    if (!coords) continue;
    if (polygons && type === 'Polygon') pushRing(out, (coords as number[][][])[0], bbox);
    else if (polygons && type === 'MultiPolygon') {
      for (const poly of coords as number[][][][]) pushRing(out, poly[0], bbox);
    } else if (!polygons && type === 'LineString') pushRing(out, coords as number[][], bbox);
    else if (!polygons && type === 'MultiLineString') {
      for (const line of coords as number[][][]) pushRing(out, line, bbox);
    }
  }
  return out;
}

function pushRing(out: LngLat[][], ring: number[][] | undefined, bbox: BBox): void {
  if (!ring || ring.length < 2) return;
  const path = ring.map((pair) => [pair[0], pair[1]] as LngLat);
  const box = ringBBox(path);
  if (!boxesTouch(box, bbox, 0.05)) return;
  out.push(path);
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
    const id = String(geo.properties?.id ?? geo.properties?.OBJECTID ?? feature.id ?? '');
    const key = `${name}:${id}`;
    if (id && seen.has(key)) continue;
    if (id) seen.add(key);
    push(geo);
  }
}

function takeLines(
  tile: VectorTile,
  name: string,
  coord: { z: number; x: number; y: number },
  push: (feature: GeoFeature) => void,
): void {
  take(tile, name, coord, new Set(), push);
}

function lineOf(geometry: { type: string; coordinates: unknown }): LngLat[] {
  if (geometry.type === 'LineString') return (geometry.coordinates as number[][]).map((pair) => [pair[0], pair[1]]);
  if (geometry.type === 'MultiLineString') {
    const lines = geometry.coordinates as number[][][];
    return (lines[0] || []).map((pair) => [pair[0], pair[1]]);
  }
  return [];
}

function ringsOf(geometry: { type: string; coordinates: unknown }): LngLat[][] {
  if (geometry.type === 'Polygon') {
    return (geometry.coordinates as number[][][]).map((ring) => ring.map((pair) => [pair[0], pair[1]] as LngLat));
  }
  if (geometry.type === 'MultiPolygon') {
    const rings: LngLat[][] = [];
    for (const poly of geometry.coordinates as number[][][][]) {
      if (poly[0]) rings.push(poly[0].map((pair) => [pair[0], pair[1]] as LngLat));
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

function uniqueTiles(points: [number, number][], z: number, cap: number): { z: number; x: number; y: number }[] {
  const seen = new Set<string>();
  const out: { z: number; x: number; y: number }[] = [];
  for (const [lng, lat] of points) {
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
    const tile = tileOf(lng, lat, z);
    const key = `${tile.x}:${tile.y}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ z, x: tile.x, y: tile.y });
    if (out.length >= cap) break;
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
