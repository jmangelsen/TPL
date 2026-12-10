/**
 * Data-center profile card model.
 * Each field carries the text to show plus the source and as-of it came from.
 * A missing or placeholder fact is the word "Unknown" — never a guessed number.
 * Later dataset rows can fill the same fields without a UI change.
 */
import type { InspectedFeature } from '../components/map/InfoCard';
import { loadGridGraph, type GridGraph } from './gridGraph';
import { loadNationalSearchIndex, substationById } from './searchIndex';
import { groundTruthSites } from '../data/groundTruthSites';
import { proposedSites } from '../data/proposedSites';
import { LIVE_SOURCES } from './liveCatalog';

export const UNKNOWN = 'Unknown';
/** Shown whenever a substation or line kV comes from geometry, not a confirmed interconnection. */
export const INFERRED_TIE_LABEL = 'Nearest substation (inferred, not a confirmed tie)';
export const COMPILED_NOTE = 'Data being compiled';

export type ProfileFieldId =
  | 'nameOperator'
  | 'gridTie'
  | 'voltage'
  | 'power'
  | 'water'
  | 'status'
  | 'sources';

export interface ProfileField {
  id: ProfileFieldId;
  label: string;
  /** Display text. Contains "Unknown" for any part that is not sourced. */
  text: string;
  source: string | null;
  asOf: string | null;
  inferred: boolean;
}

export interface DataCenterProfile {
  id: string;
  title: string;
  fields: ProfileField[];
  note: typeof COMPILED_NOTE;
}

export interface InferredTie {
  substationId: number;
  substationName: string;
  distanceKm: number;
  lineKv: number | null;
  source: string;
  asOf: string | null;
}

export interface BalancingAuthorityHit {
  name: string;
  source: string;
  asOf: string | null;
}

type Base = Pick<InspectedFeature, 'lngLat' | 'screenPoint' | 'pinned'>;

const DATASET = 'public/data/data_centers.json';
const GT_FILE = 'public/data/ground-truth-facilities.geojson';
const GT_SITES = 'src/data/groundTruthSites.ts';
const PROPOSED = 'src/data/proposedSites.ts';
const GRAPH_SOURCE = 'HIFLD grid graph';
const TIE_MAX_KM = 40;

const BLANK = /^(unknown|n\/a|na|none|other|tbd|todo|placeholder|null|undefined|—|-)$/i;

function textOrNull(v: unknown): string | null {
  if (v == null) return null;
  const s = String(v).trim();
  if (!s || BLANK.test(s) || /research pending/i.test(s)) return null;
  return s;
}

function httpUrl(v: unknown): string | null {
  const s = textOrNull(v);
  return s && /^https?:\/\//i.test(s) ? s : null;
}

function finiteNumber(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() && Number.isFinite(Number(v))) return Number(v);
  return null;
}

/** Example pins and pending Ground Truth rows are not facts. */
export function isExampleRecord(p: Record<string, any> | null | undefined): boolean {
  if (!p) return false;
  const name = String(p.name || '');
  const id = String(p.id || p.slug || '');
  return /^example\b/i.test(name) || (/^dc-\d+$/i.test(id) && /example/i.test(name));
}

function asOfOf(p: Record<string, any> | null | undefined): string | null {
  if (!p) return null;
  return textOrNull(p.asOf ?? p.as_of ?? p.date ?? p.lastUpdated);
}

function sourceList(p: Record<string, any> | null | undefined): { label: string; url: string | null; date: string | null }[] {
  const raw = p?.sources ?? p?.source;
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const out: { label: string; url: string | null; date: string | null }[] = [];
  for (const item of list) {
    if (typeof item === 'string') {
      const label = textOrNull(item);
      if (label) out.push({ label, url: httpUrl(item), date: null });
      continue;
    }
    if (!item || typeof item !== 'object') continue;
    const label = textOrNull(item.label ?? item.name ?? item.pub);
    const url = httpUrl(item.url ?? item.href);
    const date = textOrNull(item.date ?? item.asOf);
    if (label || url) out.push({ label: label || url!, url, date });
  }
  return out;
}

/** A sourced fact. Numeric and status claims from Ground Truth need a real http source; a "#" link does not count. */
function claim(value: string | null, source: string | null, asOf: string | null, requireHttp: boolean, links: { url: string | null }[]): string | null {
  if (!value) return null;
  if (requireHttp && !links.some(l => l.url)) return null;
  if (!source) return null;
  return value;
}

interface Fact {
  text: string;
  source: string;
  asOf: string | null;
}

function kmBetween(a: [number, number], b: [number, number]): number {
  const lat = ((a[1] + b[1]) / 2) * Math.PI / 180;
  const kx = 111.32 * Math.cos(lat);
  return Math.hypot((a[0] - b[0]) * kx, (a[1] - b[1]) * 110.57);
}

function field(id: ProfileFieldId, label: string, text: string, source: string | null, asOf: string | null, inferred = false): ProfileField {
  return { id, label, text, source, asOf, inferred };
}

/**
 * Build the seven profile fields in display order.
 * `props` is the pin's dataset record. Pass Ground Truth and a grid-graph tie when they are known.
 */
export function buildDataCenterProfile(
  props: Record<string, any>,
  extra?: {
    tie?: InferredTie | null;
    balancingAuthority?: BalancingAuthorityHit | null;
    groundTruth?: Fact | null;
    operator?: Fact | null;
    utility?: Fact | null;
    voltage?: Fact | null;
    power?: Fact | null;
    water?: Fact | null;
    status?: Fact | null;
    sources?: Fact | null;
  }
): DataCenterProfile {
  const example = isExampleRecord(props);
  const recordSource = isPublicDataset(props) ? DATASET : (props.slug || props.capacity_mw != null ? GT_FILE : null);
  const datasetAsOf = example ? null : asOfOf(props);
  const links = sourceList(props);

  const name = textOrNull(props.name) || textOrNull(props.slug) || UNKNOWN;
  const operatorFact = extra?.operator
    || (!example && recordSource ? factFrom(textOrNull(props.operator), recordSource, datasetAsOf) : null);
  const operator = operatorFact?.text || UNKNOWN;

  const utility = extra?.utility?.text || (!example ? textOrNull(props.utility) : null) || UNKNOWN;
  const utilitySource = extra?.utility?.source || (!example && recordSource && textOrNull(props.utility) ? recordSource : null);
  const ba = extra?.balancingAuthority;
  const baText = ba ? textOrNull(ba.name) : (!example ? textOrNull(props.balancingAuthority ?? props.balancing_authority ?? props.ba) : null);
  const tie = extra?.tie;
  const subLine = tie
    ? `${INFERRED_TIE_LABEL}: ${tie.substationName} (${tie.distanceKm} km)`
    : `Connecting substation: ${UNKNOWN}`;
  const gridParts = [
    `Utility: ${utility}`,
    `Balancing authority: ${baText || UNKNOWN}`,
    subLine,
  ];
  const gridSources = [utilitySource, ba?.source || (!example && baText && !ba ? DATASET : null), tie?.source || null].filter(Boolean) as string[];
  const gridAsOf = ba?.asOf || tie?.asOf || extra?.utility?.asOf || null;

  const confirmedKv = extra?.voltage?.text
    || (!example ? (finiteNumber(props.voltageKv ?? props.voltage_kv) != null ? `${finiteNumber(props.voltageKv ?? props.voltage_kv)} kV` : textOrNull(props.voltageKv ?? props.voltage_kv)) : null);
  const voltageText = confirmedKv
    ? confirmedKv
    : tie?.lineKv
      ? `${tie.lineKv} kV — ${INFERRED_TIE_LABEL}`
      : UNKNOWN;
  const voltageSource = confirmedKv ? (extra?.voltage?.source || recordSource) : tie?.lineKv ? tie.source : null;
  const voltageAsOf = confirmedKv ? (extra?.voltage?.asOf || datasetAsOf) : tie?.lineKv ? tie.asOf : null;
  const voltageInferred = !confirmedKv && !!tie?.lineKv;

  const powerFact = extra?.power || (!example && recordSource === DATASET ? factFrom(mwText(props.powerDrawMW ?? props.powerMw), recordSource, datasetAsOf) : null);
  const waterFact = extra?.water || (!example && recordSource ? factFrom(waterText(props.water ?? props.waterDraw ?? props.waterGallonsDay), recordSource, datasetAsOf) : null);
  const statusFact = extra?.status || (!example && recordSource === DATASET ? factFrom(textOrNull(props.status), recordSource, datasetAsOf) : null);
  const statusText = statusFact
    ? `${statusFact.text} · as of ${statusFact.asOf || UNKNOWN}`
    : UNKNOWN;

  const sourceBits: string[] = [];
  if (name !== UNKNOWN && recordSource) sourceBits.push(recordSource);
  if (operatorFact?.source) sourceBits.push(operatorFact.source);
  sourceBits.push(...gridSources);
  if (voltageSource) sourceBits.push(voltageSource);
  if (powerFact?.source) sourceBits.push(powerFact.source);
  if (waterFact?.source) sourceBits.push(waterFact.source);
  if (statusFact?.source) sourceBits.push(statusFact.source);
  for (const link of links) {
    if (link.url) sourceBits.push(link.label);
  }
  if (extra?.sources?.text) sourceBits.push(extra.sources.text);
  if (extra?.groundTruth?.source) sourceBits.push(extra.groundTruth.source);
  const uniqueSources = [...new Set(sourceBits)];

  const fields: ProfileField[] = [
    field('nameOperator', 'Name / Operator', `${name} / ${operator}`, operatorFact?.source || (name !== UNKNOWN ? recordSource : null), operatorFact?.asOf || datasetAsOf),
    field('gridTie', 'Grid tie', gridParts.join('\n'), gridSources[0] || null, gridAsOf, !!tie),
    field('voltage', 'Voltage', voltageText, voltageSource, voltageAsOf, voltageInferred),
    field('power', 'Power', powerFact?.text || UNKNOWN, powerFact?.source || null, powerFact?.asOf || null),
    field('water', 'Water draw', waterFact?.text || UNKNOWN, waterFact?.source || null, waterFact?.asOf || null),
    field('status', 'Status / as-of', statusText, statusFact?.source || null, statusFact?.asOf || null),
    field('sources', 'Sources', uniqueSources.length ? uniqueSources.join(' · ') : UNKNOWN, uniqueSources[0] || null, null),
  ];

  return {
    id: String(props.slug || props.id || name),
    title: name === UNKNOWN ? 'Data center' : name,
    fields,
    note: COMPILED_NOTE,
  };
}

function isPublicDataset(p: Record<string, any>): boolean {
  return p.powerDrawMW != null || /^dc-/i.test(String(p.id || ''));
}

function factFrom(text: string | null, source: string, asOf: string | null): Fact | null {
  if (!text) return null;
  return { text, source, asOf };
}

function mwText(v: unknown): string | null {
  const n = finiteNumber(v);
  if (n == null) return textOrNull(v);
  return `${n} MW`;
}

function waterText(v: unknown): string | null {
  const n = finiteNumber(v);
  if (n == null) return textOrNull(v);
  return `${n.toLocaleString()} gal/day`;
}

function sourcedClaim(text: string | null, source: string, asOf: string | null, links: { url: string | null }[]): Fact | null {
  const ok = claim(text, source, asOf, true, links);
  if (!ok) return null;
  return { text: ok, source, asOf };
}

/** Facts from a Ground Truth or proposed-site row. Placeholder and unsourced numbers stay out. */
export function factsFromGroundTruth(row: Record<string, any>, source: string): {
  operator: Fact | null; utility: Fact | null; power: Fact | null; water: Fact | null; status: Fact | null; sources: Fact | null;
} {
  const empty = { operator: null, utility: null, power: null, water: null, status: null, sources: null };
  if (!row || isExampleRecord(row)) return empty;
  const statusRaw = textOrNull(row.status);
  if (statusRaw && /research pending/i.test(String(row.status))) return empty;
  if (/stylized/i.test(String(row.humanHeadline || '')) || /estimated build corridor/i.test(String(row.corridorDescription || ''))) return empty;
  const links = sourceList(row);
  const asOf = asOfOf(row) || links.find(l => l.date)?.date || null;
  const operator = factFrom(textOrNull(row.operator), source, asOf);
  const utility = factFrom(textOrNull(row.utility), source, asOf);
  const power = sourcedClaim(mwText(row.metrics?.powerDrawMW ?? row.projectedData?.powerDrawMW ?? row.capacity_mw ?? row.powerDrawMW), source, asOf, links);
  const water = sourcedClaim(waterText(row.metrics?.waterGallonsDay ?? row.projectedData?.waterGallonsDay ?? row.waterGallonsDay), source, asOf, links);
  const status = sourcedClaim(statusRaw ? statusRaw.replace(/_/g, ' ') : null, source, asOf, links);
  const cited = links.filter(l => l.url).map(l => l.label);
  return {
    operator, utility, power, water, status,
    sources: cited.length ? { text: cited.join(' · '), source, asOf } : null,
  };
}

function nearestRow(lngLat: [number, number], rows: { lngLat: [number, number]; row: Record<string, any> }[], maxKm: number): Record<string, any> | null {
  let best: Record<string, any> | null = null;
  let bestKm = maxKm;
  for (const item of rows) {
    const d = kmBetween(lngLat, item.lngLat);
    if (d < bestKm) { bestKm = d; best = item.row; }
  }
  return best;
}

let facilitiesPromise: Promise<any[]> | null = null;
function loadFacilities(): Promise<any[]> {
  if (!facilitiesPromise) {
    facilitiesPromise = fetch('/data/ground-truth-facilities.geojson')
      .then(r => r.ok ? r.json() : { features: [] })
      .then(j => Array.isArray(j?.features) ? j.features : [])
      .catch(() => []);
  }
  return facilitiesPromise;
}

/** Ground Truth / proposed rows within 2 km of the pin. Pending and stylized rows contribute nothing. */
export async function groundTruthNear(lngLat: [number, number]): Promise<ReturnType<typeof factsFromGroundTruth> | null> {
  const facilities = await loadFacilities();
  const facility = nearestRow(lngLat, facilities.map((f: any) => ({
    lngLat: f.geometry?.coordinates as [number, number],
    row: f.properties || {},
  })).filter(x => Array.isArray(x.lngLat) && x.lngLat.length >= 2), 2);
  if (facility) {
    const facts = factsFromGroundTruth(facility, GT_FILE);
    if (facts.operator || facts.power || facts.water || facts.status || facts.utility) return facts;
  }
  const sites = nearestRow(lngLat, groundTruthSites.map(s => ({
    lngLat: [s.coordinates[1], s.coordinates[0]] as [number, number],
    row: s as Record<string, any>,
  })), 2);
  if (sites) {
    const facts = factsFromGroundTruth(sites, GT_SITES);
    if (facts.operator || facts.power || facts.water || facts.status || facts.utility) return facts;
  }
  const proposed = nearestRow(lngLat, proposedSites.map(s => ({
    lngLat: [s.coordinates[1], s.coordinates[0]] as [number, number],
    row: s as Record<string, any>,
  })), 2);
  if (proposed) {
    const facts = factsFromGroundTruth(proposed, PROPOSED);
    if (facts.operator || facts.power || facts.water || facts.status || facts.utility) return facts;
  }
  return null;
}

/** Closest >=69 kV substation node in the grid graph, and the highest line kV on that node. */
export function inferTieFromGraph(g: GridGraph, lngLat: [number, number], nameFor?: (id: number) => string | null): InferredTie | null {
  const [lon, lat] = lngLat;
  const kx = 111.32 * Math.cos(lat * Math.PI / 180);
  let bestId = -1, bestD = Infinity, bestNode = -1;
  for (const [oid, node] of Object.entries(g.subNode)) {
    if (node < 0 || node >= g.nodeLon.length) continue;
    const dx = (g.nodeLon[node] - lon) * kx;
    const dy = (g.nodeLat[node] - lat) * 110.57;
    const d = Math.hypot(dx, dy);
    if (d < bestD) { bestD = d; bestId = Number(oid); bestNode = node; }
  }
  if (bestId < 0 || bestD > TIE_MAX_KM) return null;
  let kv = 0;
  for (let k = g.adjStart[bestNode]; k < g.adjStart[bestNode + 1]; k++) {
    kv = Math.max(kv, g.edgeKv[g.adjEdge[k]] || 0);
  }
  const named = nameFor?.(bestId) || null;
  return {
    substationId: bestId,
    substationName: named || `HIFLD ${bestId}`,
    distanceKm: Math.round(bestD * 10) / 10,
    lineKv: kv > 0 ? kv : null,
    source: GRAPH_SOURCE,
    asOf: g.built,
  };
}

export async function inferNearestTie(lngLat: [number, number]): Promise<InferredTie | null> {
  const [g] = await Promise.all([
    loadGridGraph(),
    loadNationalSearchIndex().catch(() => undefined),
  ]);
  return inferTieFromGraph(g, lngLat, (id) => substationById(id)?.name || null);
}

export function profileToCard(profile: DataCenterProfile, base: Base): InspectedFeature {
  return {
    kind: 'dataCenter',
    id: profile.id,
    title: profile.title,
    metrics: [],
    ...base,
    accent: '#7DF3FF',
    rows: profile.fields.map(f => ({
      label: f.label,
      value: f.text,
      muteUnknown: true,
      hint: [f.source && `Source: ${f.source}`, f.asOf && `As of ${f.asOf}`, f.inferred ? INFERRED_TIE_LABEL : ''].filter(Boolean).join(' · ') || undefined,
    })),
    sections: [{ title: COMPILED_NOTE, note: 'Unknown means that fact is not in the sourced data.' }],
  };
}

/** Card from the pin alone. Example rows keep the name and leave every other fact Unknown. */
export function dataCenterCard(props: Record<string, any>, base: Base, tie?: InferredTie | null, gt?: ReturnType<typeof factsFromGroundTruth> | null): InspectedFeature {
  const profile = buildDataCenterProfile(props, {
    tie: tie || null,
    operator: gt?.operator || null,
    utility: gt?.utility || null,
    power: gt?.power || null,
    water: gt?.water || null,
    status: gt?.status || null,
    sources: gt?.sources || null,
    groundTruth: gt?.operator || gt?.power ? { text: '', source: gt.operator?.source || gt.power?.source || GT_FILE, asOf: null } : null,
  });
  return profileToCard(profile, base);
}

interface BaFeed {
  features: Array<{ geometry?: { type?: string; coordinates?: unknown }; properties?: Record<string, unknown> }>;
  fetchedAt: string | null;
  attribution: string;
}

let baFeedPromise: Promise<BaFeed | null> | null = null;

/** HIFLD balancing-authority areas, as published on the live stress feed. A miss is not cached. */
function loadBalancingAuthorities(): Promise<BaFeed | null> {
  if (baFeedPromise) return baFeedPromise;
  const pending = fetch('/api/live/stress', { cache: 'no-store' })
    .then(r => r.ok ? r.json() : null)
    .then((body: any) => {
      const features = Array.isArray(body?.features) ? body.features : [];
      if (!features.length) return null;
      return {
        features,
        fetchedAt: textOrNull(body.fetched_at),
        attribution: LIVE_SOURCES.ba_areas.attribution,
      } as BaFeed;
    })
    .catch(() => null)
    .then(feed => {
      if (!feed) baFeedPromise = null;
      return feed;
    });
  baFeedPromise = pending;
  return pending;
}

function ringContains(ring: number[][], lon: number, lat: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1];
    const xj = ring[j][0], yj = ring[j][1];
    const crosses = (yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi;
    if (crosses) inside = !inside;
  }
  return inside;
}

function polygonContains(rings: number[][][], lon: number, lat: number): boolean {
  if (!rings.length || !ringContains(rings[0], lon, lat)) return false;
  for (let i = 1; i < rings.length; i++) if (ringContains(rings[i], lon, lat)) return false;
  return true;
}

function geometryContains(geometry: { type?: string; coordinates?: unknown } | undefined, lon: number, lat: number): boolean {
  if (!geometry?.coordinates) return false;
  if (geometry.type === 'Polygon') return polygonContains(geometry.coordinates as number[][][], lon, lat);
  if (geometry.type === 'MultiPolygon') return (geometry.coordinates as number[][][][]).some(rings => polygonContains(rings, lon, lat));
  return false;
}

/** The HIFLD authority whose area contains this point, when the live feed has shapes. */
export async function balancingAuthorityAt(lngLat: [number, number]): Promise<BalancingAuthorityHit | null> {
  const feed = await loadBalancingAuthorities();
  if (!feed) return null;
  const [lon, lat] = lngLat;
  let best: { name: string; area: number } | null = null;
  for (const feature of feed.features) {
    const props = feature.properties || {};
    const name = textOrNull(props.ba_name) || textOrNull(props.region_name);
    if (!name) continue;
    const bbox = props.bbox as number[] | undefined;
    if (Array.isArray(bbox) && bbox.length >= 4 && (lon < bbox[0] || lat < bbox[1] || lon > bbox[2] || lat > bbox[3])) continue;
    if (!geometryContains(feature.geometry, lon, lat)) continue;
    const area = Array.isArray(bbox) && bbox.length >= 4 ? Math.abs((bbox[2] - bbox[0]) * (bbox[3] - bbox[1])) : Infinity;
    if (!best || area < best.area) best = { name, area };
  }
  if (!best) return null;
  return { name: best.name, source: feed.attribution || LIVE_SOURCES.ba_areas.attribution, asOf: feed.fetchedAt };
}

/** Pin card plus a sourced Ground Truth match, the HIFLD balancing authority, and the inferred nearest substation. */
export async function enrichDataCenterCard(props: Record<string, any>, base: Base): Promise<InspectedFeature> {
  const [tie, gt, ba] = await Promise.all([
    inferNearestTie(base.lngLat).catch(() => null),
    groundTruthNear(base.lngLat).catch(() => null),
    balancingAuthorityAt(base.lngLat).catch(() => null),
  ]);
  const profile = buildDataCenterProfile(props, {
    tie,
    balancingAuthority: ba,
    operator: gt?.operator || null,
    utility: gt?.utility || null,
    power: gt?.power || null,
    water: gt?.water || null,
    status: gt?.status || null,
    sources: gt?.sources || null,
    groundTruth: gt?.operator || gt?.power ? { text: '', source: gt.operator?.source || gt.power?.source || GT_FILE, asOf: null } : null,
  });
  return profileToCard(profile, base);
}
