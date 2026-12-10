/**
 * Build the static watershed-pollution snapshot.
 *
 * Keyless public sources (no API key, no secret):
 *   - EPA ATTAINS Assessment MapServer (HUC12 crosswalk + causes)
 *   - EPA ECHO ICIS-NPDES outfalls zip (current violation flags)
 *   - USGS National Map Watershed Boundary Dataset, HUC8 polygons
 *   - Water Quality Portal (USGS / EPA / NWQMC) nitrate and E. coli results
 *
 * Writes public/data/water/pollution/. Pass --cache to reuse /tmp downloads.
 *
 *   npm run build:water-pollution
 */
import { spawn } from 'child_process';
import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import { parse } from 'csv-parse';
import {
  DRAFT_INDEX_LABEL,
  DRAFT_WEIGHTS,
  ECOLI_SCREEN_PER_100ML,
  MIN_WQP_SAMPLES,
  NITRATE_MCL_MG_L_AS_N,
  draftIndex,
  interpretEcoli,
  interpretNitrate,
  isActualResult,
  isSurfaceStation,
  round4,
  selfCheckMetrics,
  share,
} from './metrics.ts';
import { ECHO_FILE, HUC_FILE, writePacked } from './pack.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.join(__dirname, '..', '..', 'public', 'data', 'water', 'pollution');
const CACHE_DIR = '/tmp/tpl-water-build';
const UA = 'TPL-research/1.0 (watershed-pollution snapshot; public federal data; contact via the repo)';

const ATTAINS = 'https://gispub.epa.gov/arcgis/rest/services/OW/ATTAINS_Assessment/MapServer';
const WBD = 'https://hydro.nationalmap.gov/arcgis/rest/services/wbd/MapServer/4/query';
const ECHO_ZIP = 'https://echo.epa.gov/files/echodownloads/npdes_outfalls_layer.zip';
const WQP = 'https://www.waterqualitydata.us/data';

/** Activity start date: three years before the spec's build window (10 Dec 2026). */
const WQP_START = '12-10-2023';
const WQP_START_ISO = '2023-12-10';

const ACTIVE_PERMIT = new Set(['Effective', 'Admin Continued', 'Expired']);
const CWA_VIOLATION = new Set(['Violation Identified', 'Significant/Category I Noncompliance']);

const useCache = process.argv.includes('--cache');

type Ring = number[][];
type Poly = { huc8: string; bbox: [number, number, number, number]; rings: Ring[] };

interface HucAgg {
  assessedRec: number;
  impairedRec: number;
  assessedAus: Set<string>;
  impairedAus: Set<string>;
  causes: Map<string, Set<string>>;
  huc12: Map<string, { assessed: number; impaired: number }>;
  cycles: Set<number>;
}

interface WqpBin {
  nitrateN: number;
  nitrateX: number;
  nitrateAssumed: number;
  ecoliN: number;
  ecoliX: number;
}

interface Facility {
  id: string;
  name: string;
  city: string;
  state: string;
  permitStatus: string;
  lat: number;
  lon: number;
  rank: number;
  violFlag: boolean;
  snc: string;
  cwa: string;
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

async function getJson(url: string): Promise<any> {
  let last: Error | null = null;
  for (let i = 0; i < 4; i++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${url.slice(0, 180)}`);
      const data = await res.json();
      if (data?.error) throw new Error(`ArcGIS ${JSON.stringify(data.error).slice(0, 240)}`);
      return data;
    } catch (err) {
      last = err as Error;
      console.warn(`  retry ${i + 1}: ${last.message}`);
      await sleep(800 * (i + 1));
    }
  }
  throw last ?? new Error(`failed ${url}`);
}

function curl(url: string, dest: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const p = spawn('curl', ['-fL', '--retry', '4', '--retry-delay', '3', '-A', UA, '-o', dest, url], { stdio: 'inherit' });
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`curl exit ${code} for ${url}`))));
  });
}

async function cachedDownload(url: string, dest: string): Promise<void> {
  if (useCache) {
    try {
      const st = await fs.stat(dest);
      if (st.size > 1000) {
        console.log(`  cache hit ${path.basename(dest)} (${st.size} bytes)`);
        return;
      }
    } catch { /* download */ }
  }
  console.log(`  download ${url}`);
  await curl(url, dest);
}

function unzipCsv(zipPath: string) {
  const child = spawn('unzip', ['-p', zipPath], { stdio: ['ignore', 'pipe', 'pipe'] });
  let errText = '';
  child.stderr.on('data', (b) => { errText += b.toString(); });
  const parser = child.stdout.pipe(parse({
    columns: true,
    relax_quotes: true,
    relax_column_count: true,
    bom: true,
    skip_empty_lines: true,
  }));
  const closed = new Promise<void>((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`unzip ${zipPath} exit ${code}: ${errText.slice(0, 200)}`))));
  });
  return { parser, closed };
}

async function forCsv(zipPath: string, fn: (row: Record<string, string>) => void): Promise<number> {
  const { parser, closed } = unzipCsv(zipPath);
  let n = 0;
  for await (const row of parser) {
    fn(row as Record<string, string>);
    n++;
  }
  await closed;
  return n;
}

function emptyHuc(): HucAgg {
  return {
    assessedRec: 0,
    impairedRec: 0,
    assessedAus: new Set(),
    impairedAus: new Set(),
    causes: new Map(),
    huc12: new Map(),
    cycles: new Set(),
  };
}

async function pageAttributes(layer: number, where: string, fields: string, onRow: (a: any) => void): Promise<number> {
  let offset = 0;
  let total = 0;
  for (;;) {
    const url = new URL(`${ATTAINS}/${layer}/query`);
    url.searchParams.set('where', where);
    url.searchParams.set('outFields', fields);
    url.searchParams.set('returnGeometry', 'false');
    url.searchParams.set('orderByFields', 'OBJECTID');
    url.searchParams.set('resultOffset', String(offset));
    url.searchParams.set('resultRecordCount', '10000');
    url.searchParams.set('f', 'json');
    const data = await getJson(url.toString());
    const feats: any[] = data.features || [];
    for (const f of feats) onRow(f.attributes);
    total += feats.length;
    console.log(`  ATTAINS layer ${layer} +${feats.length} (total ${total})`);
    if (!data.exceededTransferLimit || feats.length === 0) break;
    offset += feats.length;
  }
  return total;
}

async function loadAttainsVintage(): Promise<string | null> {
  try {
    const url = `${ATTAINS}/10/query?where=1%3D1&outFields=vintage_meta&resultRecordCount=1&orderByFields=OBJECTID&f=json`;
    const data = await getJson(url);
    const ms = data.features?.[0]?.attributes?.vintage_meta;
    if (typeof ms === 'number') return new Date(ms).toISOString().slice(0, 10);
  } catch (err) {
    console.warn('  ATTAINS vintage lookup failed', (err as Error).message);
  }
  return null;
}

async function loadAttains(): Promise<{
  byHuc: Map<string, HucAgg>;
  rows: number;
  causeRows: number;
  vintage: string | null;
}> {
  console.log('ATTAINS crosswalk + causes');
  const byHuc = new Map<string, HucAgg>();
  const auToHuc8 = new Map<string, Set<string>>();
  const bump = (huc8: string) => {
    let h = byHuc.get(huc8);
    if (!h) { h = emptyHuc(); byHuc.set(huc8, h); }
    return h;
  };
  const vintageP = loadAttainsVintage();
  const rows = await pageAttributes(
    7,
    '1=1',
    'huc12,assessmentunitidentifier,organizationid,isassessed,isimpaired,reportingcycle',
    (a) => {
      const huc12 = String(a.huc12 || '');
      if (!/^\d{12}$/.test(huc12)) return;
      const huc8 = huc12.slice(0, 8);
      const au = `${a.organizationid || ''}|${a.assessmentunitidentifier || ''}`;
      const h = bump(huc8);
      if (typeof a.reportingcycle === 'number') h.cycles.add(a.reportingcycle);
      let child = h.huc12.get(huc12);
      if (!child) { child = { assessed: 0, impaired: 0 }; h.huc12.set(huc12, child); }
      if (a.isassessed === 'Y') {
        h.assessedRec++;
        h.assessedAus.add(au);
        child.assessed++;
      }
      if (a.isimpaired === 'Y') {
        h.impairedRec++;
        h.impairedAus.add(au);
        child.impaired++;
        let set = auToHuc8.get(au);
        if (!set) { set = new Set(); auToHuc8.set(au, set); }
        set.add(huc8);
      }
    },
  );
  const causeRows = await pageAttributes(
    8,
    "parameterstatus='Cause'",
    'assessmentunitidentifier,organizationid,parametergroupname',
    (a) => {
      const group = String(a.parametergroupname || '').trim();
      if (!group) return;
      const au = `${a.organizationid || ''}|${a.assessmentunitidentifier || ''}`;
      const hucs = auToHuc8.get(au);
      if (!hucs) return;
      for (const huc8 of hucs) {
        const h = bump(huc8);
        let set = h.causes.get(group);
        if (!set) { set = new Set(); h.causes.set(group, set); }
        set.add(au);
      }
    },
  );
  const vintage = await vintageP;
  console.log(`  ATTAINS HUC8s with records: ${byHuc.size}; impaired AUs indexed: ${auToHuc8.size}`);
  return { byHuc, rows, causeRows, vintage };
}

async function loadHuc8(): Promise<any[]> {
  console.log('USGS WBD HUC8 polygons');
  const features: any[] = [];
  const seen = new Set<string>();
  for (let offset = 0; offset < 20000; offset += 2000) {
    const url = new URL(WBD);
    url.searchParams.set('where', '1=1');
    url.searchParams.set('outFields', 'huc8,name,states,areasqkm');
    url.searchParams.set('returnGeometry', 'true');
    url.searchParams.set('outSR', '4326');
    url.searchParams.set('f', 'geojson');
    url.searchParams.set('geometryPrecision', '3');
    url.searchParams.set('maxAllowableOffset', '0.01');
    url.searchParams.set('orderByFields', 'huc8');
    url.searchParams.set('resultOffset', String(offset));
    url.searchParams.set('resultRecordCount', '2000');
    const data = await getJson(url.toString());
    const feats: any[] = data.features || [];
    if (!feats.length) break;
    for (const f of feats) {
      const id = String(f.properties?.huc8 || '');
      if (!id || seen.has(id) || !f.geometry) continue;
      seen.add(id);
      features.push(f);
    }
    console.log(`  WBD +${feats.length} unique ${seen.size}`);
    if (feats.length < 2000) break;
  }
  if (features.length < 2000) throw new Error(`WBD returned only ${features.length} HUC8 polygons`);
  return features;
}

function bboxOf(rings: Ring[]): [number, number, number, number] {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const ring of rings) {
    for (const [x, y] of ring) {
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
  }
  return [minX, minY, maxX, maxY];
}

function ringPip(lon: number, lat: number, ring: Ring): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1];
    const xj = ring[j][0], yj = ring[j][1];
    const hit = (yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi;
    if (hit) inside = !inside;
  }
  return inside;
}

function inPoly(lon: number, lat: number, rings: Ring[]): boolean {
  if (!rings.length || !ringPip(lon, lat, rings[0])) return false;
  for (let h = 1; h < rings.length; h++) {
    if (ringPip(lon, lat, rings[h])) return false;
  }
  return true;
}

function buildHucIndex(features: any[]) {
  const CELL = 0.15;
  const index = new Map<string, Poly[]>();
  const polys: Poly[] = [];
  const pushPoly = (huc8: string, rings: Ring[]) => {
    if (!rings?.[0]?.length) return;
    const bbox = bboxOf(rings);
    const poly: Poly = { huc8, bbox, rings };
    polys.push(poly);
    const x0 = Math.floor(bbox[0] / CELL);
    const x1 = Math.floor(bbox[2] / CELL);
    const y0 = Math.floor(bbox[1] / CELL);
    const y1 = Math.floor(bbox[3] / CELL);
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        const key = `${x}:${y}`;
        const list = index.get(key);
        if (list) list.push(poly);
        else index.set(key, [poly]);
      }
    }
  };
  for (const f of features) {
    const huc8 = String(f.properties.huc8);
    const g = f.geometry;
    if (g.type === 'Polygon') pushPoly(huc8, g.coordinates);
    else if (g.type === 'MultiPolygon') {
      for (const rings of g.coordinates) pushPoly(huc8, rings);
    }
  }
  const hucAt = (lon: number, lat: number): string | null => {
    const key = `${Math.floor(lon / CELL)}:${Math.floor(lat / CELL)}`;
    const cands = index.get(key);
    if (!cands) return null;
    for (const p of cands) {
      if (lon < p.bbox[0] || lon > p.bbox[2] || lat < p.bbox[1] || lat > p.bbox[3]) continue;
      if (inPoly(lon, lat, p.rings)) return p.huc8;
    }
    return null;
  };
  return { hucAt, polys: polys.length };
}

async function loadEcho(hucAt: (lon: number, lat: number) => string | null) {
  console.log('ECHO NPDES outfalls');
  await fs.mkdir(CACHE_DIR, { recursive: true });
  const zipPath = path.join(CACHE_DIR, 'npdes_outfalls_layer.zip');
  let echoModified: string | null = null;
  try {
    const head = await fetch(ECHO_ZIP, { method: 'HEAD', headers: { 'User-Agent': UA } });
    echoModified = head.headers.get('last-modified');
  } catch { /* file date is recorded as retrieved_at if the header is missing */ }
  await cachedDownload(ECHO_ZIP, zipPath);
  const facilities = new Map<string, Facility>();
  let rawRows = 0;
  rawRows = await forCsv(zipPath, (row) => {
    const status = (row.PERMIT_STATUS_DESC || '').trim();
    if (!ACTIVE_PERMIT.has(status)) return;
    const lat = Number(row.LATITUDE83);
    const lon = Number(row.LONGITUDE83);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
    if (Math.abs(lat) > 80 || Math.abs(lon) > 180) return;
    if (Math.abs(lat) < 0.01 && Math.abs(lon) < 0.01) return;
    const id = (row.EXTERNAL_PERMIT_NMBR || '').trim();
    if (!id) return;
    const rank = (row.LATLONG_TYPE || '').trim() === 'Facility' ? 2 : 1;
    const violFlag = (row.CWP_CURRENT_VIOL || '').trim().toLowerCase() === 'yes';
    const snc = (row.CWP_CURRENT_SNC_STATUS || '').trim();
    const cwa = (row.CWA_CURRENT_STATUS || '').trim();
    let fac = facilities.get(id);
    if (!fac) {
      fac = {
        id,
        name: (row.FACILITY_NAME || '').trim(),
        city: (row.CITY || '').trim(),
        state: (row.STATE_CODE || '').trim(),
        permitStatus: status,
        lat, lon, rank, violFlag, snc, cwa,
      };
      facilities.set(id, fac);
    } else {
      if (rank > fac.rank) { fac.lat = lat; fac.lon = lon; fac.rank = rank; }
      if (violFlag) fac.violFlag = true;
      if (snc && !fac.snc) fac.snc = snc;
      if (CWA_VIOLATION.has(cwa)) fac.cwa = cwa;
      if (!fac.name && row.FACILITY_NAME) fac.name = row.FACILITY_NAME.trim();
    }
  });
  console.log(`  ECHO rows read ${rawRows}; active permits with coordinates ${facilities.size}`);

  const counts = new Map<string, { facilities: number; violations: number }>();
  const points: any[] = [];
  let unassigned = 0;
  let violators = 0;
  for (const fac of facilities.values()) {
    const violation = fac.violFlag || !!fac.snc || CWA_VIOLATION.has(fac.cwa);
    const huc8 = hucAt(fac.lon, fac.lat);
    if (!huc8) {
      unassigned++;
    } else {
      let c = counts.get(huc8);
      if (!c) { c = { facilities: 0, violations: 0 }; counts.set(huc8, c); }
      c.facilities++;
      if (violation) c.violations++;
    }
    if (!violation) continue;
    violators++;
    points.push({
      type: 'Feature',
      id: fac.id,
      geometry: { type: 'Point', coordinates: [round4(fac.lon), round4(fac.lat)] },
      properties: {
        permit: fac.id,
        name: fac.name || fac.id,
        city: fac.city,
        state: fac.state,
        permit_status: fac.permitStatus,
        current_viol: fac.violFlag ? 'Yes' : 'No',
        snc: fac.snc,
        cwa_status: fac.cwa,
        huc8: huc8 || '',
        violation: 1,
      },
    });
  }
  console.log(`  violating permits ${violators}; HUC-unassigned active permits ${unassigned}`);
  return { counts, points, echoModified, activePermits: facilities.size, rawRows, unassigned, violators };
}

function wqpUrl(kind: 'Result' | 'Station', characteristic: string): string {
  const q = new URLSearchParams({
    countrycode: 'US',
    characteristicName: characteristic,
    startDateLo: WQP_START,
    mimeType: 'csv',
    zip: 'yes',
    sorted: 'no',
  });
  if (kind === 'Result') q.set('dataProfile', 'narrowResult');
  return `${WQP}/${kind}/search?${q.toString()}`;
}

async function loadWqp(): Promise<{ byHuc: Map<string, WqpBin>; meta: any }> {
  console.log('Water Quality Portal nitrate + E. coli');
  await fs.mkdir(CACHE_DIR, { recursive: true });
  const files = {
    nitSta: path.join(CACHE_DIR, 'wqp-nitrate-stations.zip'),
    nitRes: path.join(CACHE_DIR, 'wqp-nitrate-results.zip'),
    ecoSta: path.join(CACHE_DIR, 'wqp-ecoli-stations.zip'),
    ecoRes: path.join(CACHE_DIR, 'wqp-ecoli-results.zip'),
  };
  const jobs: [string, string][] = [
    [wqpUrl('Station', 'Nitrate'), files.nitSta],
    [wqpUrl('Result', 'Nitrate'), files.nitRes],
    [wqpUrl('Station', 'Escherichia coli'), files.ecoSta],
    [wqpUrl('Result', 'Escherichia coli'), files.ecoRes],
  ];
  try {
    await Promise.all(jobs.map(([url, dest]) => cachedDownload(url, dest)));
  } catch (err) {
    console.warn('  WQP download failed; measured-exceedance share will be empty.', (err as Error).message);
    return {
      byHuc: new Map(),
      meta: { status: 'unavailable', error: (err as Error).message, window_start: WQP_START_ISO },
    };
  }
  const siteHuc = new Map<string, { huc: string; surface: boolean }>();
  const takeStations = (row: Record<string, string>) => {
    const id = row.MonitoringLocationIdentifier;
    const huc = (row.HUCEightDigitCode || '').trim();
    if (id && /^\d{8}$/.test(huc)) siteHuc.set(id, { huc, surface: isSurfaceStation(row.MonitoringLocationTypeName || '') });
  };
  await forCsv(files.nitSta, takeStations);
  await forCsv(files.ecoSta, takeStations);
  console.log(`  WQP stations with HUC8: ${siteHuc.size}`);

  const byHuc = new Map<string, WqpBin>();
  const bin = (huc: string) => {
    let b = byHuc.get(huc);
    if (!b) {
      b = { nitrateN: 0, nitrateX: 0, nitrateAssumed: 0, ecoliN: 0, ecoliX: 0 };
      byHuc.set(huc, b);
    }
    return b;
  };
  const dropped = { station: 0, value: 0, noHuc: 0, keptNit: 0, keptEco: 0 };
  const consume = (kind: 'nitrate' | 'ecoli') => (row: Record<string, string>) => {
    if (!isActualResult(row.ResultValueTypeName || '')) return;
    const site = siteHuc.get(row.MonitoringLocationIdentifier || '');
    if (!site) { dropped.noHuc++; return; }
    if (!site.surface) { dropped.station++; return; }
    const huc = site.huc;
    if (kind === 'nitrate') {
      const reading = interpretNitrate(row.ResultMeasureValue || '', row['ResultMeasure/MeasureUnitCode'] || '', row.USGSPCode || '');
      if (!reading) { dropped.value++; return; }
      const b = bin(huc);
      b.nitrateN++;
      if (reading.exceeds) b.nitrateX++;
      if (reading.assumedAsN) b.nitrateAssumed++;
      dropped.keptNit++;
    } else {
      const reading = interpretEcoli(row.ResultMeasureValue || '', row['ResultMeasure/MeasureUnitCode'] || '');
      if (!reading) { dropped.value++; return; }
      const b = bin(huc);
      b.ecoliN++;
      if (reading.exceeds) b.ecoliX++;
      dropped.keptEco++;
    }
  };
  await forCsv(files.nitRes, consume('nitrate'));
  await forCsv(files.ecoRes, consume('ecoli'));
  console.log(`  WQP kept nitrate ${dropped.keptNit}, e. coli ${dropped.keptEco}; dropped station type ${dropped.station}, value/unit ${dropped.value}, no HUC ${dropped.noHuc}`);
  if (dropped.keptNit === 0 && dropped.keptEco === 0) {
    return { byHuc, meta: { status: 'empty', window_start: WQP_START_ISO, dropped } };
  }
  return { byHuc, meta: { status: 'ok', window_start: WQP_START_ISO, stations_with_huc8: siteHuc.size, ...dropped } };
}

function topCauses(h: HucAgg): { name: string; n: number }[] {
  const list = [...h.causes.entries()].map(([name, set]) => ({ name, n: set.size }));
  list.sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
  return list.slice(0, 3);
}

async function main() {
  const started = new Date();
  selfCheckMetrics();
  await fs.mkdir(OUT_DIR, { recursive: true });
  await fs.mkdir(CACHE_DIR, { recursive: true });

  const wqpP = loadWqp();
  const [hucFeatures, attains] = await Promise.all([loadHuc8(), loadAttains()]);
  const { hucAt, polys } = buildHucIndex(hucFeatures);
  console.log(`  HUC index polygons ${polys}`);
  const echo = await loadEcho(hucAt);
  const wqp = await wqpP;

  const nameByHuc = new Map<string, string>();
  for (const f of hucFeatures) nameByHuc.set(String(f.properties.huc8), String(f.properties.name || ''));
  for (const pt of echo.points) {
    pt.properties.huc_name = nameByHuc.get(pt.properties.huc8) || '';
  }

  const huc12Out: Record<string, [string, number, number][]> = {};
  let withImp = 0;
  let withIdx = 0;
  const cycles = new Set<number>();
  const outFeatures = hucFeatures.map((f) => {
    const huc8 = String(f.properties.huc8);
    const h = attains.byHuc.get(huc8);
    const echoC = echo.counts.get(huc8);
    const w = wqp.byHuc.get(huc8);
    for (const c of h?.cycles || []) cycles.add(c);
    const assessedRec = h?.assessedRec || 0;
    const impairedRec = h?.impairedRec || 0;
    const impairmentShare = share(impairedRec, assessedRec);
    const echoFac = echoC?.facilities || 0;
    const echoVio = echoC?.violations || 0;
    const violationShare = echoFac > 0 ? share(echoVio, echoFac) : null;
    const nitrateN = w?.nitrateN || 0;
    const nitrateX = w?.nitrateX || 0;
    const ecoliN = w?.ecoliN || 0;
    const ecoliX = w?.ecoliX || 0;
    const wqpN = nitrateN + ecoliN;
    const wqpX = nitrateX + ecoliX;
    const wqpShare = wqpN >= MIN_WQP_SAMPLES ? share(wqpX, wqpN) : null;
    const idx = draftIndex(impairmentShare, wqpShare, violationShare);
    if (impairmentShare != null) withImp++;
    if (idx != null) withIdx++;
    const causes = h ? topCauses(h) : [];
    const children = h ? [...h.huc12.entries()] : [];
    children.sort((a, b) => b[1].impaired - a[1].impaired || b[1].assessed - a[1].assessed);
    if (children.length) {
      huc12Out[huc8] = children.map(([id, c]) => [id, c.assessed, c.impaired]);
    }
    const h12Impaired = children.filter(([, c]) => c.impaired > 0).length;
    return {
      type: 'Feature',
      id: huc8,
      geometry: f.geometry,
      properties: {
        huc8,
        name: f.properties.name || '',
        states: f.properties.states || '',
        area_km2: f.properties.areasqkm == null ? null : Math.round(Number(f.properties.areasqkm)),
        assessed_records: assessedRec,
        impaired_records: impairedRec,
        assessed_aus: h?.assessedAus.size || 0,
        impaired_aus: h?.impairedAus.size || 0,
        huc12_count: children.length,
        huc12_impaired: h12Impaired,
        has_impairment: impairmentShare == null ? 0 : 1,
        impairment_share: impairmentShare == null ? 0 : impairmentShare,
        cause_1: causes[0]?.name || '',
        cause_1_n: causes[0]?.n || 0,
        cause_2: causes[1]?.name || '',
        cause_2_n: causes[1]?.n || 0,
        cause_3: causes[2]?.name || '',
        cause_3_n: causes[2]?.n || 0,
        echo_facilities: echoFac,
        echo_violations: echoVio,
        has_viol_share: violationShare == null ? 0 : 1,
        violation_share: violationShare == null ? 0 : violationShare,
        wqp_samples: wqpN,
        wqp_exceed: wqpX,
        wqp_nitrate_n: nitrateN,
        wqp_nitrate_exceed: nitrateX,
        wqp_ecoli_n: ecoliN,
        wqp_ecoli_exceed: ecoliX,
        has_wqp: wqpShare == null ? 0 : 1,
        wqp_share: wqpShare == null ? 0 : wqpShare,
        has_index: idx == null ? 0 : 1,
        draft_index: idx == null ? 0 : idx,
      },
    };
  });

  const cherry = outFeatures.find((f) => f.properties.huc8 === '10190003');
  if (!cherry || cherry.properties.impaired_records <= 0) {
    throw new Error('Sanity check failed: HUC8 10190003 (Middle South Platte-Cherry Creek) has no impaired records');
  }
  if (echo.violators < 1000) throw new Error(`Sanity check failed: only ${echo.violators} violating permits`);

  const huc12Path = path.join(OUT_DIR, 'huc12.json');
  const manifestPath = path.join(OUT_DIR, 'manifest.json');
  const packed = await writePacked(OUT_DIR, outFeatures, echo.points);
  await fs.writeFile(huc12Path, JSON.stringify(huc12Out));
  const h12Stat = await fs.stat(huc12Path);
  const hucStat = { size: packed.hucBytes };
  const echoStat = { size: packed.echoBytes };
  const cycleList = [...cycles].sort((a, b) => a - b);
  const manifest = {
    generated_at: started.toISOString(),
    not_realtime: true,
    disclaimer:
      'Snapshot of public EPA and USGS records. Not a live feed, not a health determination, and not a legal or compliance finding. ' +
      'Impairment share is the share of ATTAINS assessment-unit records indexed to HUC12s in the watershed that are flagged impaired. ' +
      'It is not a catchment-area percent. Unassessed watersheds are shown as no data, not as clean.',
    draft_index: {
      label: DRAFT_INDEX_LABEL,
      formula: '0.5*impairment_share + 0.25*measured_exceedance_share + 0.25*violation_facility_share',
      weights: DRAFT_WEIGHTS,
      weights_status: 'placeholder pending review',
      min_wqp_samples: MIN_WQP_SAMPLES,
      note: 'The index is omitted when any component is missing. Missing is not stored as zero.',
    },
    screens: {
      nitrate: {
        characteristic: 'Nitrate',
        threshold_mg_l_as_n: NITRATE_MCL_MG_L_AS_N,
        citation: 'EPA national primary drinking-water regulation, 40 CFR 141.62 (nitrate MCL, mg/L as N). Used as a sample screen, including on ambient water, not as a drinking-water compliance result.',
        unit_note: 'USGS parameter codes 00620 and 71851 (nitrate as NO3) are converted to as-N. Results with no parameter code are compared as published milligrams per litre and can mis-count nitrate stored as NO3.',
      },
      ecoli: {
        characteristic: 'Escherichia coli',
        threshold_per_100ml: ECOLI_SCREEN_PER_100ML,
        citation: 'EPA 2012 Recreational Water Quality Criteria geometric-mean value, 126 cfu or MPN per 100 mL (EPA 820-F-12-058). Applied to single samples as a screen, not as a beach advisory.',
      },
      phosphorus: 'Not included. There is no single national numeric phosphorus criterion to cite.',
    },
    sources: [
      {
        id: 'attains',
        name: 'EPA ATTAINS Assessment (HUC12 crosswalk and causes)',
        url: ATTAINS,
        license: 'US government work, public domain. Credit US EPA ATTAINS.',
        retrieved_at: started.toISOString(),
        vintage: attains.vintage,
        reporting_cycles: cycleList,
        notes: 'Each organization is stored once, on its latest cycle in the service (cycles in this extract are listed). Cause groups count distinct impaired assessment units. An assessment unit that crosses HUC12s is counted in each HUC8 it touches.',
        rows: attains.rows,
        cause_rows: attains.causeRows,
      },
      {
        id: 'echo',
        name: 'EPA ECHO ICIS-NPDES outfalls layer',
        url: ECHO_ZIP,
        license: 'US government work, public domain. Credit US EPA ECHO / ICIS-NPDES.',
        retrieved_at: started.toISOString(),
        vintage: echo.echoModified,
        notes: 'One point per permit with status Effective, Admin Continued, or Expired and a current-violation flag, a non-blank significant-noncompliance status, or CWA status Violation Identified / Significant/Category I Noncompliance. Terminated permits are omitted. HUC8 is assigned by point-in-polygon on generalized WBD boundaries. The file is a gzipped row array so the download stays under 3 MB without dropping permit names or status text.',
        active_permits: echo.activePermits,
        violating_permits: echo.violators,
        raw_rows: echo.rawRows,
        active_permits_outside_huc8: echo.unassigned,
      },
      {
        id: 'wbd',
        name: 'USGS Watershed Boundary Dataset, 8-digit hydrologic units',
        url: 'https://hydro.nationalmap.gov/arcgis/rest/services/wbd/MapServer/4',
        license: 'US government work, public domain. Credit USGS The National Map, Watershed Boundary Dataset.',
        retrieved_at: started.toISOString(),
        vintage: started.toISOString().slice(0, 10),
        notes: 'Polygons requested at about 0.01 degree generalization (maxAllowableOffset=0.01, geometryPrecision=3), then Douglas-Peucker at 0.02 degree with coordinates kept at 3 decimal places. Not a survey boundary.',
      },
      {
        id: 'wqp',
        name: 'Water Quality Portal (USGS, EPA, National Water Quality Monitoring Council)',
        url: 'https://www.waterqualitydata.us/',
        license: 'US government work, public domain. Credit the Water Quality Portal and the organizations that submitted the samples.',
        retrieved_at: started.toISOString(),
        vintage: `Activity start date on or after ${WQP_START_ISO}. Portal copy retrieved ${started.toISOString().slice(0, 10)}.`,
        notes: 'Nitrate and Escherichia coli only, activity start on or after 2023-12-10. The narrow-result download has no sample-media column, so wells, sewage facilities, and storm sewers are dropped using the station type (streams, lakes, reservoirs, estuaries, beaches, canals, springs stay in). Non-numeric and non-concentration units are dropped. This is not a continuous feed.',
        ...wqp.meta,
      },
    ],
    counts: {
      huc8: outFeatures.length,
      huc8_with_impairment_share: withImp,
      huc8_with_draft_index: withIdx,
      echo_violation_points: echo.points.length,
      huc8_with_wqp: wqp.byHuc.size,
    },
    bytes: {
      [HUC_FILE]: hucStat.size,
      [ECHO_FILE]: echoStat.size,
      'huc12.json': h12Stat.size,
    },
    packaging: {
      huc8: 'GeoJSON. Coordinates at 3 decimal degrees. Rings simplified with Douglas-Peucker at 0.02° on top of the WBD 0.01° request. Short property keys, expanded in the browser. area_km2 and wqp_exceed are not stored.',
      echo: 'gzip JSON, version 1 positional rows. Every point has an ECHO current-violation flag. The browser inflates the gzip and expands status codes. Facility names are kept.',
    },
    hows_my_waterway: 'https://mywaterway.epa.gov/community/{huc}/overview',
    echo_permit_search: 'https://echo.epa.gov/facilities/facility-search/results?p_pid={permit}',
    refresh: 'npm run build:water-pollution',
  };
  await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2));
  const manStat = await fs.stat(manifestPath);
  console.log('Wrote', OUT_DIR);
  console.log(JSON.stringify({ ...manifest.counts, bytes: { ...manifest.bytes, 'manifest.json': manStat.size } }, null, 2));
  const big = [hucStat.size, echoStat.size, h12Stat.size].some((n) => n > 40_000_000);
  if (big) throw new Error('An output file exceeds 40 MB; simplify further before committing');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
