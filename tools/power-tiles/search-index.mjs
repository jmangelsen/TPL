/**
 * Compact national search index from the static power vector tiles.
 *
 * The tiles (public/tiles/power) are built by build.mjs from HIFLD transmission
 * lines, HIFLD substations, and EIA-860 plants. Zoom 9 keeps every feature the
 * map can draw (lines and substations >= 69 kV, every plant). This walks those
 * tiles, dedupes features that repeat across tile boundaries, and writes
 * public/data/search-index.json.gz for the map search box.
 *
 * Usage (from repo root, after `npm install`):
 *   node tools/power-tiles/search-index.mjs [tilesDir] [outFile]
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';

const tilesDir = path.resolve(process.argv[2] || 'public/tiles/power');
const outFile = path.resolve(process.argv[3] || 'public/data/search-index.json.gz');
const Z = 9;

const FUELS = [
  ['Sol_MW', 'S'], ['Wnd_MW', 'W'], ['Hydro_MW', 'H'], ['Ps_MW', 'P'],
  ['Nuc_MW', 'N'], ['Ng_MW', 'G'], ['Coal_MW', 'C'], ['Pet_MW', 'O'],
  ['Bat_MW', 'B'], ['Geo_MW', 'E'], ['Bio_MW', 'M'], ['Oth_MW', 'X'],
];

const r5 = (n) => Math.round(Number(n) * 1e5) / 1e5;
const r2 = (n) => {
  const v = Number(n);
  return Number.isFinite(v) ? Math.round(v * 100) / 100 : 0;
};
const str = (v) => (v == null ? '' : String(v).replace(/\s+/g, ' ').trim());

function walk(dir, acc = []) {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    if (fs.statSync(p).isDirectory()) walk(p, acc);
    else if (name.endsWith('.pbf')) acc.push(p);
  }
  return acc;
}

function xyzOf(file) {
  const y = Number(path.basename(file, '.pbf'));
  const x = Number(path.basename(path.dirname(file)));
  const z = Number(path.basename(path.dirname(path.dirname(file))));
  return [z, x, y];
}

function lineLength(coords) {
  let n = 0;
  for (let i = 1; i < coords.length; i++) {
    n += Math.hypot(coords[i][0] - coords[i - 1][0], coords[i][1] - coords[i - 1][1]);
  }
  return n;
}

/** Point halfway along the longest linestring, in degrees. */
function lineCenter(geometry) {
  const parts = geometry.type === 'LineString'
    ? [geometry.coordinates]
    : geometry.type === 'MultiLineString'
      ? geometry.coordinates
      : [];
  let best = null;
  let bestLen = -1;
  for (const coords of parts) {
    if (!coords || coords.length < 2) continue;
    const len = lineLength(coords);
    if (len > bestLen) { bestLen = len; best = coords; }
  }
  if (!best) return null;
  const target = bestLen / 2;
  let walked = 0;
  for (let i = 1; i < best.length; i++) {
    const a = best[i - 1], b = best[i];
    const seg = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (walked + seg >= target && seg > 0) {
      const t = (target - walked) / seg;
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, bestLen];
    }
    walked += seg;
  }
  const mid = best[Math.floor(best.length / 2)];
  return [mid[0], mid[1], bestLen];
}

function fuelPack(props) {
  const parts = [];
  for (const [key, code] of FUELS) {
    const v = r2(props[key]);
    if (v > 0) parts.push(`${code}:${v}`);
  }
  return parts.join('|');
}

const plants = new Map();
const subs = new Map();
const lines = new Map();

const files = walk(tilesDir).filter((f) => xyzOf(f)[0] === Z);
console.log(`reading ${files.length} z${Z} tiles from ${tilesDir}`);

for (const file of files) {
  const [z, x, y] = xyzOf(file);
  let tile;
  try {
    tile = new VectorTile(new PbfReader(fs.readFileSync(file)));
  } catch (err) {
    console.warn('skip', file, err.message);
    continue;
  }

  const plantLayer = tile.layers.plants;
  if (plantLayer) {
    for (let i = 0; i < plantLayer.length; i++) {
      const feat = plantLayer.feature(i);
      const props = feat.properties || {};
      const id = props.id ?? props.OBJECTID;
      if (id == null || plants.has(id)) continue;
      const geo = feat.toGeoJSON(x, y, z);
      const c = geo.geometry?.type === 'Point' ? geo.geometry.coordinates : null;
      if (!c || !Number.isFinite(c[0]) || !Number.isFinite(c[1])) continue;
      const name = str(props.name || props.Plant_Name);
      if (!name) continue;
      plants.set(id, [
        typeof id === 'number' ? id : str(id),
        name,
        str(props.plantType) || 'Other',
        r2(props.capacityMW),
        str(props.state),
        r5(c[0]),
        r5(c[1]),
        str(props.City),
        str(props.Utility),
        str(props.Tech),
        r2(props.Nameplate),
        fuelPack(props),
        str(props.County),
      ]);
    }
  }

  const subLayer = tile.layers.substations;
  if (subLayer) {
    for (let i = 0; i < subLayer.length; i++) {
      const feat = subLayer.feature(i);
      const props = feat.properties || {};
      const id = props.OBJECTID ?? props.NAME;
      if (id == null || subs.has(id)) continue;
      const geo = feat.toGeoJSON(x, y, z);
      const c = geo.geometry?.type === 'Point' ? geo.geometry.coordinates : null;
      if (!c || !Number.isFinite(c[0]) || !Number.isFinite(c[1])) continue;
      subs.set(id, [
        typeof id === 'number' ? id : str(id),
        str(props.NAME),
        r2(props.VOLTAGE ?? props.MAX_VOLT),
        str(props.STATE),
        str(props.CITY),
        str(props.COUNTY),
        str(props.STATUS),
        Number(props.LINES) || 0,
        r5(c[0]),
        r5(c[1]),
      ]);
    }
  }

  const lineLayer = tile.layers.transmission;
  if (lineLayer) {
    for (let i = 0; i < lineLayer.length; i++) {
      const feat = lineLayer.feature(i);
      const props = feat.properties || {};
      const id = props.OBJECTID;
      if (id == null) continue;
      const geo = feat.toGeoJSON(x, y, z);
      const center = lineCenter(geo.geometry || {});
      if (!center) continue;
      const prev = lines.get(id);
      if (prev && prev._len >= center[2]) continue;
      lines.set(id, {
        _len: center[2],
        row: [
          typeof id === 'number' ? id : str(id),
          str(props.SUB_1),
          str(props.SUB_2),
          r2(props.VOLTAGE),
          str(props.OWNER),
          str(props.STATUS),
          str(props.TYPE),
          str(props.VOLT_CLASS),
          Number(props.INFERRED) ? 1 : 0,
          r5(center[0]),
          r5(center[1]),
        ],
      });
    }
  }
}

const index = {
  v: 1,
  source: 'HIFLD transmission & substations, EIA-860 plants, via public/tiles/power z9',
  plants: [...plants.values()],
  subs: [...subs.values()],
  lines: [...lines.values()].map((x) => x.row),
};

fs.mkdirSync(path.dirname(outFile), { recursive: true });
const json = JSON.stringify(index);
const gz = zlib.gzipSync(json, { level: 9 });
fs.writeFileSync(outFile, gz);
console.log(`plants ${index.plants.length}  substations ${index.subs.length}  lines ${index.lines.length}`);
console.log(`wrote ${outFile} ${(gz.length / 1e6).toFixed(2)} MB gzip (${(json.length / 1e6).toFixed(1)} MB json)`);
