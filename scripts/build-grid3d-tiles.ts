/**
 * Build the static 3D grid archive.
 *
 *   npx tsx scripts/build-grid3d-tiles.ts --states CO,TN,MS,TX,VA,OH
 *   npx tsx scripts/build-grid3d-tiles.ts --states all
 *
 * Pulls Geofabrik state extracts and filters them with osmium (power=line at
 * >= 69 kV, the towers and poles on those lines, and power=plant). If a state
 * extract cannot be downloaded, that state falls back to Overpass, split into
 * quadrants, with backoff. USWTDB turbines and USPVDB arrays are downloaded
 * once as bulk files. Nothing is uploaded.
 *
 * Writes public/tiles/grid3d/grid3d.pmtiles and coverage.json.
 * Heights and the tower-to-tower span pairing are computed here. The client only draws.
 */

import { createReadStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseCsv } from 'csv-parse/sync';
import { feature as topoFeature } from 'topojson-client';
import parseOsm from 'osm-pbf-parser';
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { assembleOsm, type PlantDraft, type SpanDraft, type TowerDraft } from '../src/lib/grid3d/assemble';
import type { OsmExtract, OsmNode, OsmRelation, OsmWay } from '../src/lib/grid3d/overpass';
import { haversineM, ringCentroid, type LngLat } from '../src/lib/grid3d/geo';
import { pointInRing as pointInPlant } from '../src/lib/seating';
import { parseVoltageKv } from '../src/lib/grid3d/voltage';
import { encodeMvt, tilesCovering, type MvtFeature } from '../src/lib/grid3d/mvt';
import { writePmtiles } from '../src/lib/grid3d/pmtilesArchive';
import { GRID3D_TILE_ZOOM } from '../src/lib/grid3d/tileSchema';
import { plantFeature, solarFeature, spanFeature, structureFeature, towerFeature, turbineFeature } from '../src/lib/grid3d/tileCodec';
import { roleOf, type FootprintHit } from '../src/lib/grid3d/structures';
import type { SolarArray, WindTurbine } from '../src/lib/grid3d/usgs';
import { OVERPASS_ENDPOINTS } from '../src/lib/grid3d/sources';
import { isoDate, ymdDate } from '../src/lib/grid3d/dates';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cacheDir = process.env.GRID3D_CACHE || '/tmp/grid3d-src';
const outDir = path.join(root, 'public/tiles/grid3d');
const hifldDir = path.join(root, 'public/tiles/power/9');
const MIN_KV = 69;
const HIFLD_MATCH_M = 400;

const STATE_LIST: { code: string; name: string; slug: string }[] = [
  ['AL', 'Alabama', 'alabama'], ['AK', 'Alaska', 'alaska'], ['AZ', 'Arizona', 'arizona'],
  ['AR', 'Arkansas', 'arkansas'], ['CA', 'California', 'california'], ['CO', 'Colorado', 'colorado'],
  ['CT', 'Connecticut', 'connecticut'], ['DE', 'Delaware', 'delaware'], ['DC', 'District of Columbia', 'district-of-columbia'],
  ['FL', 'Florida', 'florida'], ['GA', 'Georgia', 'georgia'], ['HI', 'Hawaii', 'hawaii'],
  ['ID', 'Idaho', 'idaho'], ['IL', 'Illinois', 'illinois'], ['IN', 'Indiana', 'indiana'],
  ['IA', 'Iowa', 'iowa'], ['KS', 'Kansas', 'kansas'], ['KY', 'Kentucky', 'kentucky'],
  ['LA', 'Louisiana', 'louisiana'], ['ME', 'Maine', 'maine'], ['MD', 'Maryland', 'maryland'],
  ['MA', 'Massachusetts', 'massachusetts'], ['MI', 'Michigan', 'michigan'], ['MN', 'Minnesota', 'minnesota'],
  ['MS', 'Mississippi', 'mississippi'], ['MO', 'Missouri', 'missouri'], ['MT', 'Montana', 'montana'],
  ['NE', 'Nebraska', 'nebraska'], ['NV', 'Nevada', 'nevada'], ['NH', 'New Hampshire', 'new-hampshire'],
  ['NJ', 'New Jersey', 'new-jersey'], ['NM', 'New Mexico', 'new-mexico'], ['NY', 'New York', 'new-york'],
  ['NC', 'North Carolina', 'north-carolina'], ['ND', 'North Dakota', 'north-dakota'], ['OH', 'Ohio', 'ohio'],
  ['OK', 'Oklahoma', 'oklahoma'], ['OR', 'Oregon', 'oregon'], ['PA', 'Pennsylvania', 'pennsylvania'],
  ['RI', 'Rhode Island', 'rhode-island'], ['SC', 'South Carolina', 'south-carolina'], ['SD', 'South Dakota', 'south-dakota'],
  ['TN', 'Tennessee', 'tennessee'], ['TX', 'Texas', 'texas'], ['UT', 'Utah', 'utah'],
  ['VT', 'Vermont', 'vermont'], ['VA', 'Virginia', 'virginia'], ['WA', 'Washington', 'washington'],
  ['WV', 'West Virginia', 'west-virginia'], ['WI', 'Wisconsin', 'wisconsin'], ['WY', 'Wyoming', 'wyoming'],
].map(([code, name, slug]) => ({ code, name, slug }));

type Ring = LngLat[];
type StateShape = { code: string; name: string; polys: Ring[][]; bbox: BBox };
type BBox = { west: number; south: number; east: number; north: number };

type StateReport = {
  code: string;
  name: string;
  osmLineKm: number;
  towerKm: number;
  fallbackKm: number;
  hifldKm: number;
  hifldCoveredKm: number;
  hifldCoveredPct: number;
  towers: number;
  spans: number;
  plants: number;
  turbines: number;
  solar: number;
  source: string;
};

const started = Date.now();
const args = process.argv.slice(2);
const statesArg = args.find((arg) => arg.startsWith('--states'))?.split('=')[1]
  || (args.includes('--states') ? args[args.indexOf('--states') + 1] : 'CO,TN,MS,TX,VA,OH');
const selected = statesArg === 'all'
  ? STATE_LIST
  : statesArg.split(',').map((code) => {
    const found = STATE_LIST.find((state) => state.code === code.trim().toUpperCase());
    if (!found) throw new Error(`unknown state ${code}`);
    return found;
  });

mkdirSync(cacheDir, { recursive: true });
mkdirSync(outDir, { recursive: true });

const shapes = loadShapes(selected.map((state) => state.name));
const windAll = loadWind();
const solarAll = loadSolar();
console.log(`USWTDB ${windAll.rows.length} turbines (${windAll.date}), USPVDB ${solarAll.rows.length} arrays (${solarAll.date})`);

const towers = new Map<string, TowerDraft>();
const spans = new Map<string, SpanDraft>();
const plants = new Map<string, PlantDraft>();
const structures = new Map<string, FootprintHit>();
const turbines = new Map<string, WindTurbine>();
const solar = new Map<string, SolarArray>();
const reports: StateReport[] = [];

for (const state of selected) {
  const shape = shapes.get(state.name);
  if (!shape) throw new Error(`no polygon for ${state.name}`);
  console.log(`\n${state.code} ${state.name}`);
  const extracted = await loadStateOsm(state.slug, shape.bbox);
  const assembled = assembleOsm(extracted.extract, null, { minKv: MIN_KV, maxTowers: Number.POSITIVE_INFINITY, maxSpans: Number.POSITIVE_INFINITY });
  const inside = (lng: number, lat: number) => contains(shape.polys, lng, lat);
  let osmLineKm = 0;
  for (const way of extracted.extract.ways) {
    if (way.tags.power !== 'line') continue;
    const kv = parseVoltageKv(way.tags.voltage);
    if (kv == null || kv < MIN_KV) continue;
    const path: LngLat[] = [];
    for (const id of way.nodeIds) {
      const node = extracted.extract.nodes.get(id);
      if (node) path.push([node.lng, node.lat]);
    }
    osmLineKm += kmInside(path, inside);
  }
  let towerKm = 0;
  let towersIn = 0;
  let spansIn = 0;
  for (const tower of assembled.towers) {
    if (!inside(tower.lng, tower.lat)) continue;
    towersIn += 1;
    towers.set(tower.id, tower);
  }
  for (const span of assembled.spans) {
    if (!span.path.some((coord) => inside(coord[0], coord[1]))) continue;
    spansIn += 1;
    towerKm += kmInside(span.path, inside);
    spans.set(span.id, span);
  }
  let plantsIn = 0;
  const statePlants: PlantDraft[] = [];
  for (const plant of assembled.plants) {
    if (!inside(plant.centroid[0], plant.centroid[1])) continue;
    plantsIn += 1;
    plants.set(plant.id, plant);
    statePlants.push(plant);
  }
  collectStructures(state.slug, statePlants);
  let turbinesIn = 0;
  for (const turbine of windAll.rows) {
    if (turbine.state !== state.code) continue;
    turbinesIn += 1;
    turbines.set(turbine.row.id, turbine.row);
  }
  let solarIn = 0;
  for (const array of solarAll.rows) {
    if (array.state !== state.code) continue;
    solarIn += 1;
    solar.set(array.row.id, array.row);
  }
  const hifld = hifldCoverage(shape, assembled.spans.filter((span) => span.path.some((coord) => inside(coord[0], coord[1]))));
  const fallbackKm = Math.max(0, osmLineKm - towerKm);
  const report: StateReport = {
    code: state.code,
    name: state.name,
    osmLineKm: round1(osmLineKm),
    towerKm: round1(towerKm),
    fallbackKm: round1(fallbackKm),
    hifldKm: round1(hifld.km),
    hifldCoveredKm: round1(hifld.coveredKm),
    hifldCoveredPct: hifld.km > 0 ? round1((hifld.coveredKm / hifld.km) * 100) : 0,
    towers: towersIn,
    spans: spansIn,
    plants: plantsIn,
    turbines: turbinesIn,
    solar: solarIn,
    source: extracted.source,
  };
  reports.push(report);
  console.log(`  OSM ${report.osmLineKm} km, towers ${report.towerKm} km, fallback ${report.fallbackKm} km`);
  console.log(`  HIFLD ${report.hifldKm} km, covered ${report.hifldCoveredPct}% (${report.towers} towers, ${report.spans} spans, ${report.turbines} turbines, ${report.solar} arrays)`);
}

const bytes = writeArchive();
const elapsedSec = Math.round((Date.now() - started) / 1000);
const command = `npx tsx scripts/build-grid3d-tiles.ts --states ${statesArg}`;
const coverage = {
  command,
  fullRun: 'npx tsx scripts/build-grid3d-tiles.ts --states all',
  elapsedSec,
  outputBytes: bytes,
  outputPath: 'public/tiles/grid3d/grid3d.pmtiles',
  builtAt: new Date().toISOString(),
  minKv: MIN_KV,
  tileZoom: GRID3D_TILE_ZOOM,
  sources: {
    osm: 'Geofabrik US state extracts filtered with osmium. Overpass is the fallback when an extract cannot be downloaded.',
    uswtdb: `USGS USWTDB ${windAll.date} https://energy.usgs.gov/uswtdb/`,
    uspvdb: `USGS USPVDB ${solarAll.date} https://energy.usgs.gov/uspvdb/`,
    hifld: 'public/tiles/power zoom 9, HIFLD transmission >= 69 kV',
  },
  notes: [
    'towerKm is OSM line length whose towers are paired into spans. fallbackKm is the rest of the >= 69 kV OSM length, which the map keeps as the draped centerline.',
    'hifldCoveredPct is the share of HIFLD line length within 400 m of a tower span. OSM and HIFLD are different inventories, so this is a proximity match.',
    'Untagged OSM voltages are excluded. They stay on the draped HIFLD line.',
  ],
  states: reports,
};
writeFileSync(path.join(outDir, 'coverage.json'), JSON.stringify(coverage, null, 2));
console.log(`\nWrote ${path.join(outDir, 'grid3d.pmtiles')} (${(bytes / 1e6).toFixed(1)} MB) in ${elapsedSec}s`);
console.log(`Full US: npx tsx scripts/build-grid3d-tiles.ts --states all`);

function collectStructures(slug: string, statePlants: PlantDraft[]): void {
  const raw = path.join(cacheDir, `${slug}-latest.osm.pbf`);
  if (!existsSync(raw) || statePlants.length === 0) return;
  const polyPath = path.join(cacheDir, `${slug}-plants.geojson`);
  const clip = path.join(cacheDir, `${slug}-plant-clip.osm.pbf`);
  const filtered = path.join(cacheDir, `${slug}-plant-struct.osm.pbf`);
  const geojson = path.join(cacheDir, `${slug}-plant-struct.geojson`);
  const polygons = statePlants.flatMap((plant) => plant.rings.filter((ring) => ring.length >= 3).map((ring) => [closeRing(ring)]));
  if (!polygons.length) return;
  // osmium extract reads one geometry. A FeatureCollection keeps only the first plant.
  writeFileSync(polyPath, JSON.stringify({
    type: 'Feature',
    properties: {},
    geometry: { type: 'MultiPolygon', coordinates: polygons },
  }));
  console.log(`  extracting building footprints inside ${statePlants.length} plant polygons`);
  const extracted = spawnSync('osmium', ['extract', '-p', polyPath, '-o', clip, '--overwrite', raw], { stdio: 'inherit' });
  if (extracted.status !== 0) return;
  const tagged = spawnSync('osmium', ['tags-filter', clip, 'w/building', 'w/man_made', 'w/power=substation', '-o', filtered, '--overwrite'], { stdio: 'inherit' });
  if (tagged.status !== 0) return;
  const exported = spawnSync('osmium', ['export', '-f', 'geojson', '-o', geojson, '--overwrite', filtered], { stdio: 'inherit' });
  if (exported.status !== 0 || !existsSync(geojson)) return;
  const doc = JSON.parse(readFileSync(geojson, 'utf8')) as {
    features?: { id?: string | number; properties?: Record<string, unknown>; geometry?: { type?: string; coordinates?: number[][][] | number[][][][] } }[];
  };
  const ordered = [...statePlants].sort((a, b) => a.widthM * a.depthM - b.widthM * b.depthM);
  let kept = 0;
  for (const feature of doc.features || []) {
    const polygons = feature.geometry?.type === 'Polygon'
      ? [feature.geometry.coordinates as number[][][]]
      : feature.geometry?.type === 'MultiPolygon'
        ? feature.geometry.coordinates as number[][][][]
        : [];
    const outer = polygons[0]?.[0];
    if (!outer) continue;
    const ring = outer.map((pair) => [pair[0], pair[1]] as LngLat);
    if (ring.length < 4) continue;
    const [lng, lat] = ringCentroid(ring);
    const plant = ordered.find((row) => row.rings.some((site) => pointInPlant(lng, lat, site)));
    if (!plant) continue;
    const tags = stringTags(feature.properties || {});
    if (!roleOf(tags)) continue;
    const id = String(feature.id || `${lng.toFixed(5)},${lat.toFixed(5)}`);
    structures.set(`${plant.id}:${id}`, {
      id,
      plantId: plant.id,
      tags,
      ring,
      lng,
      lat,
    });
    kept += 1;
  }
  console.log(`  ${kept} plant structures`);
}

function closeRing(ring: LngLat[]): number[][] {
  const coords = ring.map((pair) => [pair[0], pair[1]]);
  const first = coords[0];
  const last = coords[coords.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) coords.push([first[0], first[1]]);
  return coords;
}

function stringTags(props: Record<string, unknown>): Record<string, string> {
  const tags: Record<string, string> = {};
  for (const [key, value] of Object.entries(props)) {
    if (value == null || key.startsWith('@')) continue;
    tags[key] = String(value);
  }
  return tags;
}

function writeArchive(): number {
  type Bucket = { towers: MvtFeature[]; spans: MvtFeature[]; plants: MvtFeature[]; structures: MvtFeature[]; turbines: MvtFeature[]; solar: MvtFeature[] };
  const tiles = new Map<string, Bucket>();
  const bucket = (coords: LngLat[]) => {
    const hits = tilesCovering(coords, GRID3D_TILE_ZOOM).slice(0, 8);
    return hits.map((tile) => {
      const key = `${tile.x}/${tile.y}`;
      let row = tiles.get(key);
      if (!row) {
        row = { towers: [], spans: [], plants: [], structures: [], turbines: [], solar: [] };
        tiles.set(key, row);
      }
      return row;
    });
  };
  for (const tower of towers.values()) {
    for (const row of bucket([[tower.lng, tower.lat]])) row.towers.push(towerFeature(tower));
  }
  for (const span of spans.values()) {
    for (const row of bucket(span.path)) row.spans.push(spanFeature(span));
  }
  for (const plant of plants.values()) {
    for (const row of bucket(plant.rings.flat())) row.plants.push(plantFeature(plant));
  }
  for (const hit of structures.values()) {
    for (const row of bucket([[hit.lng, hit.lat]])) row.structures.push(structureFeature(hit));
  }
  for (const turbine of turbines.values()) {
    for (const row of bucket([[turbine.lng, turbine.lat]])) row.turbines.push(turbineFeature(turbine));
  }
  for (const array of solar.values()) {
    for (const row of bucket(array.rings.flat())) row.solar.push(solarFeature(array));
  }
  const blobs = [...tiles.entries()].map(([key, row]) => {
    const [x, y] = key.split('/').map(Number);
    return { z: GRID3D_TILE_ZOOM, x, y, bytes: encodeMvt(row, GRID3D_TILE_ZOOM, x, y) };
  }).filter((tile) => tile.bytes.length > 0);
  console.log(`encoding ${blobs.length} tiles from ${towers.size} towers, ${spans.size} spans, ${turbines.size} turbines, ${solar.size} arrays`);
  const archive = writePmtiles(blobs, {
    name: 'tpl-grid3d',
    description: 'Precomputed transmission towers, catenary spans, plant footprints, USWTDB turbines, and USPVDB arrays.',
    attribution: '© OpenStreetMap contributors; USGS USWTDB; USGS USPVDB',
    vectorLayers: [
      { id: 'towers', fields: { id: 'String', h: 'Number', kind: 'String', kv: 'Number' } },
      { id: 'spans', fields: { id: 'String', h1: 'Number', h2: 'Number', kv: 'Number' } },
      { id: 'plants', fields: { id: 'String', tech: 'String', model: 'String' } },
      { id: 'structures', fields: { id: 'String', pid: 'String', mm: 'String', bld: 'String', h: 'String' } },
      { id: 'turbines', fields: { id: 'String', hh: 'Number', rd: 'Number' } },
      { id: 'solar', fields: { id: 'String', ac: 'Number' } },
    ],
    extra: { minKv: MIN_KV, builtAt: new Date().toISOString() },
  });
  const file = path.join(outDir, 'grid3d.pmtiles');
  writeFileSync(file, archive);
  return statSync(file).size;
}

async function loadStateOsm(slug: string, bbox: BBox): Promise<{ extract: OsmExtract; source: string }> {
  const raw = path.join(cacheDir, `${slug}-latest.osm.pbf`);
  const filtered = path.join(cacheDir, `${slug}-power.osm.pbf`);
  if (!existsSync(raw) || statSync(raw).size < 1_000_000) {
    const urls = [
      `https://download.geofabrik.de/north-america/us/${slug}-latest.osm.pbf`,
      `https://download.geofabrik.de/north-america/us/${slug}/${slug}-latest.osm.pbf`,
    ];
    let saved = false;
    for (const url of urls) {
      const result = spawnSync('curl', ['-fL', '--retry', '3', '--retry-delay', '2', '-o', raw, url], { stdio: 'inherit' });
      if (result.status === 0 && existsSync(raw) && statSync(raw).size > 1_000_000) {
        saved = true;
        break;
      }
    }
    if (!saved) {
      console.log(`  Geofabrik extract missing for ${slug}; using Overpass`);
      return { extract: await overpassState(bbox), source: 'overpass' };
    }
  }
  if (!existsSync(filtered) || statSync(filtered).mtimeMs < statSync(raw).mtimeMs) {
    const result = spawnSync('osmium', [
      'tags-filter', raw,
      'n/power=tower', 'n/power=pole', 'w/power=line', 'w/power=plant', 'r/power=plant',
      '-o', filtered, '-O',
    ], { stdio: 'inherit' });
    if (result.status !== 0) throw new Error(`osmium tags-filter failed for ${slug}`);
  }
  return { extract: await readPowerPbf(filtered), source: 'geofabrik+osmium' };
}

function readPowerPbf(file: string): Promise<OsmExtract> {
  return new Promise((resolve, reject) => {
    const nodes = new Map<number, OsmNode>();
    const ways: OsmWay[] = [];
    const relations: OsmRelation[] = [];
    const parser = parseOsm();
    parser.on('data', (items: RawOsm[]) => {
      for (const item of items) {
        if (item.type === 'node') {
          nodes.set(item.id, {
            id: item.id,
            lng: item.lon,
            lat: item.lat,
            tags: item.tags || {},
            timestamp: isoFrom(item.info?.timestamp),
          });
        } else if (item.type === 'way') {
          ways.push({
            id: item.id,
            tags: item.tags || {},
            timestamp: isoFrom(item.info?.timestamp),
            nodeIds: item.refs || [],
          });
        } else if (item.type === 'relation') {
          relations.push({
            id: item.id,
            tags: item.tags || {},
            timestamp: isoFrom(item.info?.timestamp),
            members: (item.members || []).map((member) => ({
              type: member.type || 'way',
              ref: member.ref ?? member.id ?? 0,
              role: member.role || '',
            })),
          });
        }
      }
    });
    parser.on('end', () => resolve({ nodes, ways, relations, osmBaseDate: null, endpoint: file }));
    parser.on('error', reject);
    createReadStream(file).pipe(parser);
  });
}

type RawOsm = {
  type: string;
  id: number;
  lat: number;
  lon: number;
  refs?: number[];
  tags?: Record<string, string>;
  info?: { timestamp?: number };
  members?: { type?: string; ref?: number; id?: number; role?: string }[];
};

async function overpassState(bbox: BBox): Promise<OsmExtract> {
  const pieces = [bbox, ...quadrants(bbox)];
  const merged: OsmExtract = { nodes: new Map(), ways: [], relations: [], osmBaseDate: null, endpoint: 'overpass' };
  for (const piece of pieces) {
    const extract = await overpassBox(piece);
    if (!extract) continue;
    for (const [id, node] of extract.nodes) merged.nodes.set(id, node);
    merged.ways.push(...extract.ways);
    merged.relations.push(...extract.relations);
  }
  return merged;
}

function quadrants(bbox: BBox): BBox[] {
  const midLng = (bbox.west + bbox.east) / 2;
  const midLat = (bbox.south + bbox.north) / 2;
  return [
    { west: bbox.west, south: midLat, east: midLng, north: bbox.north },
    { west: midLng, south: midLat, east: bbox.east, north: bbox.north },
    { west: bbox.west, south: bbox.south, east: midLng, north: midLat },
    { west: midLng, south: bbox.south, east: bbox.east, north: midLat },
  ];
}

async function overpassBox(bbox: BBox): Promise<OsmExtract | null> {
  const query = `[out:json][timeout:90];(way["power"="line"](${bbox.south},${bbox.west},${bbox.north},${bbox.east});node["power"="tower"](${bbox.south},${bbox.west},${bbox.north},${bbox.east});node["power"="pole"](${bbox.south},${bbox.west},${bbox.north},${bbox.east});way["power"="plant"](${bbox.south},${bbox.west},${bbox.north},${bbox.east}););out body;>;out skel qt;`;
  for (let attempt = 0; attempt < 3; attempt++) {
    for (const endpoint of OVERPASS_ENDPOINTS) {
      try {
        const response = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: `data=${encodeURIComponent(query)}`,
        });
        if (!response.ok) throw new Error(String(response.status));
        const body = await response.json() as { elements?: RawElement[] };
        if (!body.elements) throw new Error('no elements');
        return elementsToExtract(body.elements, endpoint);
      } catch (err) {
        console.log(`  overpass ${endpoint} ${err instanceof Error ? err.message : err}`);
      }
    }
    await new Promise((resolve) => setTimeout(resolve, (attempt + 1) * 8000));
  }
  return null;
}

type RawElement = {
  type: string;
  id: number;
  lat?: number;
  lon?: number;
  nodes?: number[];
  tags?: Record<string, string>;
  timestamp?: string;
};

function elementsToExtract(elements: RawElement[], endpoint: string): OsmExtract {
  const nodes = new Map<number, OsmNode>();
  const ways: OsmWay[] = [];
  for (const element of elements) {
    if (element.type === 'node' && element.lon != null && element.lat != null) {
      nodes.set(element.id, {
        id: element.id,
        lng: element.lon,
        lat: element.lat,
        tags: element.tags || {},
        timestamp: element.timestamp || null,
      });
    } else if (element.type === 'way') {
      ways.push({
        id: element.id,
        tags: element.tags || {},
        timestamp: element.timestamp || null,
        nodeIds: element.nodes || [],
      });
    }
  }
  return { nodes, ways, relations: [], osmBaseDate: null, endpoint };
}

function loadShapes(names: string[]): Map<string, StateShape> {
  const file = path.join(cacheDir, 'states-10m.json');
  if (!existsSync(file)) {
    const result = spawnSync('curl', ['-fsSL', '-o', file, 'https://cdn.jsdelivr.net/npm/us-atlas@3/states-10m.json'], { stdio: 'inherit' });
    if (result.status !== 0) throw new Error('could not download state polygons');
  }
  const topo = JSON.parse(readFileSync(file, 'utf8')) as { objects: { states: object } };
  const collection = topoFeature(topo as never, topo.objects.states as never) as {
    features: { properties: { name: string }; geometry: { type: string; coordinates: number[][][] | number[][][][] } }[];
  };
  const wanted = new Set(names);
  const out = new Map<string, StateShape>();
  for (const item of collection.features) {
    if (!wanted.has(item.properties.name)) continue;
    const code = STATE_LIST.find((state) => state.name === item.properties.name)?.code || '';
    const polys = item.geometry.type === 'Polygon'
      ? [item.geometry.coordinates as number[][][]]
      : item.geometry.coordinates as number[][][][];
    const rings = polys.map((poly) => poly.map((ring) => ring.map((pair) => [pair[0], pair[1]] as LngLat)));
    let west = 180;
    let east = -180;
    let south = 90;
    let north = -90;
    for (const poly of rings) {
      for (const coord of poly[0] || []) {
        west = Math.min(west, coord[0]);
        east = Math.max(east, coord[0]);
        south = Math.min(south, coord[1]);
        north = Math.max(north, coord[1]);
      }
    }
    out.set(item.properties.name, { code, name: item.properties.name, polys: rings, bbox: { west, south, east, north } });
  }
  return out;
}

function loadWind(): { rows: { state: string | null; lng: number; lat: number; row: WindTurbine }[]; date: string } {
  const zip = path.join(cacheDir, 'uswtdbCSV.zip');
  ensureZip(zip, 'https://energy.usgs.gov/uswtdb/assets/data/uswtdbCSV.zip');
  const listing = spawnSync('unzip', ['-Z1', zip], { encoding: 'utf8' });
  const csvName = listing.stdout.split('\n').find((line) => line.endsWith('.csv'));
  if (!csvName) throw new Error('USWTDB zip has no csv');
  const csv = spawnSync('unzip', ['-p', zip, csvName], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const table = parseCsv(csv.stdout, { columns: true, skip_empty_lines: true }) as Record<string, string>[];
  const date = csvName.match(/(\d{8})/)?.[1] || 'unknown';
  const iso = date.length === 8 ? `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}` : date;
  const rows = table.flatMap((row) => {
    const lng = finite(row.xlong);
    const lat = finite(row.ylat);
    if (lng == null || lat == null) return [];
    const hub = finite(row.t_hh);
    const rotor = finite(row.t_rd);
    const turbine: WindTurbine = {
      id: `uswtdb-${row.case_id || `${lng.toFixed(5)},${lat.toFixed(5)}`}`,
      lng,
      lat,
      name: row.p_name || 'Wind turbine',
      caseId: finite(row.case_id),
      year: finite(row.p_year),
      manufacturer: row.t_manu || null,
      model: row.t_model || null,
      capacityKw: finite(row.t_cap),
      hubHeightM: hub != null && hub > 5 && hub < 250 ? hub : null,
      rotorDiameterM: rotor != null && rotor > 5 && rotor < 280 ? rotor : null,
      imageryDate: isoDate(Number(row.t_img_date)) || row.t_img_date || null,
      imagerySource: row.t_img_src || null,
      datasetDate: iso,
      state: row.t_state || null,
    } as WindTurbine & { state?: string };
    return [{ state: row.t_state || null, lng, lat, row: turbine }];
  });
  return { rows, date: iso };
}

function loadSolar(): { rows: { state: string | null; row: SolarArray }[]; date: string } {
  const zip = path.join(cacheDir, 'uspvdbGeoJSON.zip');
  ensureZip(zip, 'https://energy.usgs.gov/uspvdb/assets/data/uspvdbGeoJSON.zip');
  const listing = spawnSync('unzip', ['-Z1', zip], { encoding: 'utf8' });
  const name = listing.stdout.split('\n').find((line) => line.endsWith('.geojson'));
  if (!name) throw new Error('USPVDB zip has no geojson');
  const raw = spawnSync('unzip', ['-p', zip, name], { encoding: 'utf8', maxBuffer: 128 * 1024 * 1024 });
  const collection = JSON.parse(raw.stdout) as { features: { geometry?: { type?: string; coordinates?: unknown }; properties?: Record<string, unknown> }[] };
  const date = name.match(/(\d{8})/)?.[1] || 'unknown';
  const iso = date.length === 8 ? `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}` : date;
  const rows = collection.features.flatMap((feature) => {
    const props = feature.properties || {};
    const rings = ringsFrom(feature.geometry);
    const lng = finite(props.xlong) ?? rings[0]?.[0]?.[0];
    const lat = finite(props.ylat) ?? rings[0]?.[0]?.[1];
    if (lng == null || lat == null || !rings.length) return [];
    const array: SolarArray = {
      id: `uspvdb-${props.case_id ?? `${lng.toFixed(4)},${lat.toFixed(4)}`}`,
      name: String(props.p_name || 'Solar array'),
      caseId: finite(props.case_id),
      rings,
      lng,
      lat,
      acMw: finite(props.p_cap_ac),
      dcMw: finite(props.p_cap_dc),
      year: finite(props.p_year),
      state: props.p_state == null ? null : String(props.p_state),
      tech: props.p_tech_pri == null ? null : String(props.p_tech_pri),
      imageryDate: ymdDate(props.p_img_date as number | string | null),
      datasetDate: iso,
    };
    return [{ state: array.state, row: array }];
  });
  return { rows, date: iso };
}

function ensureZip(file: string, url: string): void {
  if (existsSync(file) && statSync(file).size > 1000) return;
  const result = spawnSync('curl', ['-fL', '--retry', '3', '-o', file, url], { stdio: 'inherit' });
  if (result.status !== 0) throw new Error(`download failed ${url}`);
}

function hifldCoverage(shape: StateShape, stateSpans: SpanDraft[]): { km: number; coveredKm: number } {
  const index = segmentIndex();
  for (const span of stateSpans) {
    for (let i = 1; i < span.path.length; i++) index.add(span.path[i - 1], span.path[i]);
  }
  let km = 0;
  let coveredKm = 0;
  const z = 9;
  const n = 2 ** z;
  const x0 = Math.max(0, Math.floor(((shape.bbox.west + 180) / 360) * n) - 1);
  const x1 = Math.min(n - 1, Math.floor(((shape.bbox.east + 180) / 360) * n) + 1);
  const y0 = Math.max(0, yIndex(shape.bbox.north, n) - 1);
  const y1 = Math.min(n - 1, yIndex(shape.bbox.south, n) + 1);
  for (let x = x0; x <= x1; x++) {
    for (let y = Math.min(y0, y1); y <= Math.max(y0, y1); y++) {
      const file = path.join(hifldDir, String(x), `${y}.pbf`);
      if (!existsSync(file)) continue;
      const tile = new VectorTile(new PbfReader(readFileSync(file)));
      const layer = tile.layers.transmission;
      if (!layer) continue;
      for (let i = 0; i < layer.length; i++) {
        const feature = layer.feature(i);
        const geom = feature.loadGeometry() as { x: number; y: number }[][];
        for (const line of geom) {
          for (let p = 1; p < line.length; p++) {
            const a = pixelToLngLat(line[p - 1].x, line[p - 1].y, z, x, y);
            const b = pixelToLngLat(line[p].x, line[p].y, z, x, y);
            const mid: LngLat = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
            if (!contains(shape.polys, mid[0], mid[1])) continue;
            const length = haversineM(a, b) / 1000;
            km += length;
            if (index.near(mid)) coveredKm += length;
          }
        }
      }
    }
  }
  return { km, coveredKm };
}

function segmentIndex() {
  const cells = new Map<string, [LngLat, LngLat][]>();
  return {
    add(a: LngLat, b: LngLat) {
      const keys = new Set([cell(a), cell(b), cell([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2])]);
      for (const key of keys) {
        const list = cells.get(key) || [];
        list.push([a, b] as [LngLat, LngLat]);
        cells.set(key, list);
      }
    },
    near(point: LngLat) {
      const [cx, cy] = cell(point).split(':').map(Number);
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          const list = cells.get(`${cx + dx}:${cy + dy}`);
          if (!list) continue;
          for (const [a, b] of list) {
            if (pointSegmentM(point, a, b) <= HIFLD_MATCH_M) return true;
          }
        }
      }
      return false;
    },
  };
}

function cell(point: LngLat): string {
  return `${Math.floor(point[0] / 0.05)}:${Math.floor(point[1] / 0.05)}`;
}

function pointSegmentM(point: LngLat, a: LngLat, b: LngLat): number {
  const lat = point[1] * Math.PI / 180;
  const kx = 111320 * Math.cos(lat);
  const ky = 110540;
  const ax = (a[0] - point[0]) * kx;
  const ay = (a[1] - point[1]) * ky;
  const bx = (b[0] - point[0]) * kx;
  const by = (b[1] - point[1]) * ky;
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.min(1, Math.max(0, -((ax * dx) + (ay * dy)) / len2));
  return Math.hypot(ax + dx * t, ay + dy * t);
}

function kmInside(path: LngLat[], inside: (lng: number, lat: number) => boolean): number {
  let meters = 0;
  for (let i = 1; i < path.length; i++) {
    const mid: LngLat = [(path[i - 1][0] + path[i][0]) / 2, (path[i - 1][1] + path[i][1]) / 2];
    if (inside(mid[0], mid[1])) meters += haversineM(path[i - 1], path[i]);
  }
  return meters / 1000;
}

function contains(polys: Ring[][], lng: number, lat: number): boolean {
  for (const poly of polys) {
    if (!poly[0] || !pointInRing(lng, lat, poly[0])) continue;
    let inHole = false;
    for (let i = 1; i < poly.length; i++) {
      if (pointInRing(lng, lat, poly[i])) inHole = true;
    }
    if (!inHole) return true;
  }
  return false;
}

function pointInRing(lng: number, lat: number, ring: Ring): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    const intersect = (yi > lat) !== (yj > lat) && lng < ((xj - xi) * (lat - yi)) / ((yj - yi) || 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function ringsFrom(geometry: { type?: string; coordinates?: unknown } | undefined): LngLat[][] {
  if (!geometry?.coordinates) return [];
  if (geometry.type === 'Polygon') return (geometry.coordinates as number[][][]).map(ringOf).filter((ring) => ring.length >= 4);
  if (geometry.type === 'MultiPolygon') {
    const rings: LngLat[][] = [];
    for (const poly of geometry.coordinates as number[][][][]) {
      for (const ring of poly) {
        const line = ringOf(ring);
        if (line.length >= 4) rings.push(line);
      }
    }
    return rings;
  }
  return [];
}

function ringOf(raw: number[][]): LngLat[] {
  return raw.filter((pair) => pair && Number.isFinite(pair[0]) && Number.isFinite(pair[1])).map((pair) => [pair[0], pair[1]]);
}

function pixelToLngLat(px: number, py: number, z: number, x: number, y: number): LngLat {
  const extent = 4096;
  const n = extent * 2 ** z;
  const gx = x * extent + px;
  const gy = y * extent + py;
  const lng = (gx / n) * 360 - 180;
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * gy) / n))) * 180) / Math.PI;
  return [lng, lat];
}

function yIndex(lat: number, n: number): number {
  const latRad = (lat * Math.PI) / 180;
  return Math.floor((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2 * n);
}

function finite(value: unknown): number | null {
  if (value == null || value === '') return null;
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n) || n <= -999) return null;
  return n;
}

function isoFrom(timestamp: number | undefined): string | null {
  if (!timestamp) return null;
  const epoch = timestamp > 1e12 ? timestamp : timestamp * 1000;
  const date = new Date(epoch);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString().slice(0, 10);
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}
