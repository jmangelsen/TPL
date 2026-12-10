/**
 * National map search.
 *
 * The index is built by tools/power-tiles/search-index.mjs from the z9 power
 * tiles (HIFLD lines and substations at >= 69 kV, every EIA-860 plant) and
 * served as /data/search-index.json.gz. Tuple layouts:
 *
 * plants: [id, name, plantType, capacityMW, state, lng, lat, city, utility, tech, nameplate, fuels, county]
 *   fuels is "S:1.2|C:488" using Sol/Wnd/Hydro/Ps/Nuc/Ng/Coal/Pet/Bat/Geo/Bio/Oth → S W H P N G C O B E M X
 * subs:   [id, name, kV, state, city, county, status, lines, lng, lat]
 * lines:  [id, sub1, sub2, kV, owner, status, type, voltClass, inferred, lng, lat]
 */

export type SearchResultType = 'plant' | 'substation' | 'transmission';

export interface SearchResult {
  type: SearchResultType;
  id: string | number;
  label: string;
  sublabel: string;
  center: [number, number];
  props: any;
}

type PlantRow = [id: number | string, name: string, plantType: string, mw: number, state: string, lng: number, lat: number, city: string, utility: string, tech: string, nameplate: number, fuels: string, county?: string];
type SubRow = [id: number | string, name: string, kv: number, state: string, city: string, county: string, status: string, lines: number, lng: number, lat: number];
type LineRow = [id: number | string, sub1: string, sub2: string, kv: number, owner: string, status: string, type: string, voltClass: string, inferred: number, lng: number, lat: number];

interface IndexFile {
  v: number;
  plants: PlantRow[];
  subs: SubRow[];
  lines: LineRow[];
}

const FUEL_KEY: Record<string, string> = {
  S: 'Sol_MW', W: 'Wnd_MW', H: 'Hydro_MW', P: 'Ps_MW', N: 'Nuc_MW', G: 'Ng_MW',
  C: 'Coal_MW', O: 'Pet_MW', B: 'Bat_MW', E: 'Geo_MW', M: 'Bio_MW', X: 'Oth_MW',
};

const placeholder = (s: string) => !s || /^(UNKNOWN|TAP|NOT AVAILABLE)\d*$/i.test(s);
const titleCase = (s: string) => s.toLowerCase().replace(/\b([a-z])/g, (m) => m.toUpperCase());

let plantRows: PlantRow[] = [];
let subRows: SubRow[] = [];
let lineRows: LineRow[] = [];
let plantHay: string[] = [];
let subHay: string[] = [];
let lineHay: string[] = [];
let plantLabel: string[] = [];
let subLabel: string[] = [];
let lineLabel: string[] = [];

let ready = false;
let loadError: string | null = null;
let loadPromise: Promise<void> | null = null;
const listeners = new Set<() => void>();

function notify() { listeners.forEach((fn) => fn()); }

export function onSearchIndex(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function searchIndexReady() { return ready; }
export function searchIndexError() { return loadError; }

export function plantProps(row: PlantRow) {
  const props: Record<string, any> = {
    id: row[0],
    name: row[1],
    Plant_Name: row[1],
    plantType: row[2] || 'Other',
    capacityMW: row[3] || 0,
    state: row[4] || '',
    City: row[7] || '',
    County: row[12] || '',
    Utility: row[8] || '',
    Tech: row[9] || '',
    Nameplate: row[10] || undefined,
    status: 'Operating',
  };
  if (row[11]) {
    for (const part of row[11].split('|')) {
      const [code, raw] = part.split(':');
      const key = FUEL_KEY[code];
      if (key) props[key] = Number(raw) || 0;
    }
  }
  return props;
}

export function subProps(row: SubRow) {
  return {
    OBJECTID: row[0],
    NAME: row[1],
    VOLTAGE: row[2],
    MAX_VOLT: row[2],
    voltageKV: row[2],
    STATE: row[3],
    CITY: row[4],
    COUNTY: row[5],
    STATUS: row[6],
    LINES: row[7],
  };
}

export function lineProps(row: LineRow) {
  return {
    OBJECTID: row[0],
    SUB_1: row[1],
    SUB_2: row[2],
    VOLTAGE: row[3],
    OWNER: row[4],
    STATUS: row[5],
    TYPE: row[6],
    VOLT_CLASS: row[7],
    INFERRED: row[8],
  };
}

export function ingestSearchIndex(data: IndexFile) {
  plantRows = data.plants || [];
  subRows = data.subs || [];
  lineRows = data.lines || [];

  plantHay = new Array(plantRows.length);
  plantLabel = new Array(plantRows.length);
  for (let i = 0; i < plantRows.length; i++) {
    const r = plantRows[i];
    plantLabel[i] = r[1];
    plantHay[i] = [r[1], r[7], r[12], r[4], r[2], r[8], r[9], r[3] ? `${r[3]} mw` : ''].filter(Boolean).join(' ').toLowerCase();
  }

  subHay = new Array(subRows.length);
  subLabel = new Array(subRows.length);
  for (let i = 0; i < subRows.length; i++) {
    const r = subRows[i];
    const named = r[1] && !placeholder(r[1]);
    const place = [r[4], r[3]].filter(Boolean).join(', ');
    subLabel[i] = named ? titleCase(r[1]) : (place ? `${titleCase(place)} substation` : 'Substation');
    subHay[i] = [named ? r[1] : '', r[4], r[5], r[3], r[2] ? `${r[2]} kv` : ''].filter(Boolean).join(' ').toLowerCase();
  }

  lineHay = new Array(lineRows.length);
  lineLabel = new Array(lineRows.length);
  for (let i = 0; i < lineRows.length; i++) {
    const r = lineRows[i];
    const a = placeholder(r[1]) ? '' : r[1];
    const b = placeholder(r[2]) ? '' : r[2];
    lineLabel[i] = a && b ? `${titleCase(a)} ↔ ${titleCase(b)}` : (a || b ? `${titleCase(a || b)} line` : `${r[3] || ''} kV line`.trim());
    const owner = r[4] && r[4] !== 'NOT AVAILABLE' ? r[4] : '';
    lineHay[i] = [a, b, owner, r[3] ? `${r[3]} kv` : '', r[3] ? `${r[3]}kv` : ''].filter(Boolean).join(' ').toLowerCase();
  }

  ready = true;
  loadError = null;
  notify();
  console.log(`[search] National index: ${plantRows.length} plants, ${subRows.length} substations, ${lineRows.length} lines`);
}

async function decodeIndex(buf: Uint8Array): Promise<string> {
  if (buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b) {
    const stream = new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'));
    return await new Response(stream).text();
  }
  return new TextDecoder().decode(buf);
}

export function loadNationalSearchIndex(): Promise<void> {
  if (ready) return Promise.resolve();
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    try {
      const res = await fetch('/data/search-index.json.gz');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await decodeIndex(new Uint8Array(await res.arrayBuffer()));
      ingestSearchIndex(JSON.parse(text) as IndexFile);
    } catch (err) {
      loadError = err instanceof Error ? err.message : 'Search index failed to load';
      loadPromise = null;
      console.error('[search] National index failed:', err);
      notify();
    }
  })();
  return loadPromise;
}

function rank(hay: string, label: string, q: string, bonus: number): number {
  const l = label.toLowerCase();
  if (!hay.includes(q) && !l.includes(q)) return -1;
  const labelWords = l.split(/[^a-z0-9]+/).filter(Boolean);
  const hayWords = hay.split(/[^a-z0-9]+/).filter(Boolean);
  const phrase = q.includes(' ');
  let s = bonus;
  if (l === q) s += 800;
  else if (phrase && l.includes(q)) s += 700;
  else if (labelWords.some((w) => w === q)) s += 640;
  else if (phrase && hay.includes(q)) s += 460;
  else if (hayWords.some((w) => w === q)) s += 400;
  else if (labelWords.some((w) => w.startsWith(q)) || l.startsWith(q)) s += 260;
  else if (l.includes(q)) s += 180;
  else if (hayWords.some((w) => w.startsWith(q))) s += 120;
  else s += 40;
  return s;
}

function top(hay: string[], labels: string[], q: string, max: number, bonusAt: (i: number) => number, toResult: (i: number) => SearchResult): SearchResult[] {
  const hits: { s: number; i: number }[] = [];
  for (let i = 0; i < hay.length; i++) {
    const s = rank(hay[i], labels[i], q, bonusAt(i));
    if (s < 0) continue;
    hits.push({ s, i });
  }
  hits.sort((a, b) => b.s - a.s);
  const out: SearchResult[] = [];
  for (let n = 0; n < hits.length && n < max; n++) out.push(toResult(hits[n].i));
  return out;
}

export function searchFeatures(query: string, maxPerGroup = 8): {
  plants: SearchResult[];
  substations: SearchResult[];
  transmission: SearchResult[];
  total: number;
} {
  const q = query.trim().toLowerCase();
  if (!ready || q.length < 2) return { plants: [], substations: [], transmission: [], total: 0 };

  const plants = top(plantHay, plantLabel, q, maxPerGroup, (i) => Math.min(36, Math.log10((plantRows[i][3] || 0) + 1) * 12), (i) => {
    const r = plantRows[i];
    const mw = r[3] || 0;
    return {
      type: 'plant',
      id: r[0],
      label: plantLabel[i],
      sublabel: [r[2], mw > 0 ? `${mw.toLocaleString()} MW` : '', r[4]].filter(Boolean).join(' · '),
      center: [r[5], r[6]],
      props: plantProps(r),
    };
  });

  const substations = top(subHay, subLabel, q, maxPerGroup, (i) => Math.min(24, (subRows[i][2] || 0) / 40), (i) => {
    const r = subRows[i];
    return {
      type: 'substation',
      id: r[0],
      label: subLabel[i],
      sublabel: [r[2] ? `${r[2]} kV` : '', r[4], r[3]].filter(Boolean).join(' · '),
      center: [r[8], r[9]],
      props: subProps(r),
    };
  });

  const transmission = top(lineHay, lineLabel, q, maxPerGroup, (i) => Math.min(24, (lineRows[i][3] || 0) / 50), (i) => {
    const r = lineRows[i];
    const owner = r[4] && r[4] !== 'NOT AVAILABLE' ? titleCase(r[4]) : '';
    return {
      type: 'transmission',
      id: r[0],
      label: lineLabel[i],
      sublabel: [r[3] ? `${r[3]} kV` : '', owner].filter(Boolean).join(' · '),
      center: [r[9], r[10]],
      props: lineProps(r),
    };
  });

  return { plants, substations, transmission, total: plants.length + substations.length + transmission.length };
}

let subById: Map<number, SubRow> | null = null;

/** HIFLD substation row from the national index, or null if the index is not loaded or the id is absent. */
export function substationById(id: number): { id: number; name: string; kv: number } | null {
  if (!ready) return null;
  if (!subById) {
    subById = new Map();
    for (const row of subRows) subById.set(Number(row[0]), row);
  }
  const row = subById.get(Number(id));
  if (!row) return null;
  const raw = String(row[1] || '').trim();
  const name = !raw || placeholder(raw) ? `HIFLD ${row[0]}` : titleCase(raw);
  return { id: Number(row[0]), name, kv: Number(row[2]) || 0 };
}
