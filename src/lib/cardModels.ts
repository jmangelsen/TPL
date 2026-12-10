/**
 * Builders for the OGW-style inspect cards. Field sets mirror what OpenGridWorks shows on its cards
 * (learned from the public reel: transmission = kV, Operator, Name, Ref, Cables, Circuits, Frequency + source badge
 * + explainer; plants = MW, fuel, Status + source badge + nearby list), filled only from our own open data.
 * Anything our sources don't carry renders as "—".
 */
import type { InspectedFeature, CardRow, CardListItem, CardSection } from '../components/map/InfoCard';
import { TX_BAND_DEFS, PLANT_TECH_COLORS } from './gridTheme';
import { fmtMW } from './gridGraph';

const clean = (v: any): string | null => {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  if (!s || /^(NOT AVAILABLE|N\/A|NULL|UNDEFINED|-999999(\.0)?)$/i.test(s)) return null;
  return s;
};
const isPlaceholder = (s: string | null) => !s || /^(UNKNOWN|TAP|NOT AVAILABLE)\d*$/i.test(s) || /^UNKNOWN\d+$/i.test(s) || /^TAP\d+$/i.test(s);
const title = (s: string) => s.toLowerCase().replace(/\b([a-z])/g, m => m.toUpperCase());
export const txColor = (kv: number) => (TX_BAND_DEFS.find(b => kv >= b.min && kv < b.max) || TX_BAND_DEFS[TX_BAND_DEFS.length - 1]).color;
export const fuelColor = (t: string) => PLANT_TECH_COLORS[t] || PLANT_TECH_COLORS.Other;

type Base = Pick<InspectedFeature, 'lngLat' | 'screenPoint' | 'pinned'>;

export const EXPLAIN = {
  transmission: 'High-voltage lines are the grid\'s interstate highways: they carry bulk power from generators to the substations that step it down for local delivery. Higher kV means more power over longer distances.',
  substation: 'Substations are the grid\'s interchanges. Transformers step voltage up or down and breakers switch lines in and out; large data centers usually need a dedicated high-voltage substation.',
  plant: 'Nameplate capacity is the most a plant can produce at full output. Actual output depends on fuel, weather and dispatch, so annual energy is lower than MW × hours.',
  dataCenter: 'Data centers draw power around the clock. A single hyperscale campus can need hundreds of megawatts, often more than a mid-size city, plus water for cooling.',
  water: 'Rivers and lakes power hydro dams and cool thermal plants and data centers. Baseline water stress compares how much water is withdrawn with how much is renewably available.',
};

export function buildTransmissionCard(p: any, base: Base, extra?: { lengthKm?: number }): InspectedFeature {
  const kv = Number(p.VOLTAGE) || 0;
  const s1 = clean(p.SUB_1), s2 = clean(p.SUB_2);
  const n1 = isPlaceholder(s1) ? null : title(s1!), n2 = isPlaceholder(s2) ? null : title(s2!);
  const name = n1 && n2 ? `${n1} – ${n2}` : (n1 || n2 ? `${n1 || n2} line` : null);
  const isDC = String(p.VOLT_CLASS || '').toUpperCase() === 'DC';
  const rows: CardRow[] = [
    { label: 'Operator', value: clean(p.OWNER) ? title(clean(p.OWNER)!) : null },
    { label: 'Name', value: name },
    { label: 'Ref', value: p.OBJECTID != null ? `HIFLD ${p.OBJECTID}` : null },
    { label: 'Cables', value: null, hint: 'Not published in HIFLD' },
    { label: 'Circuits', value: null, hint: 'Not published in HIFLD' },
    { label: 'Frequency', value: isDC ? 'DC' : '60 Hz', hint: isDC ? 'HIFLD voltage class DC' : 'U.S. AC grid nominal (inferred, not per-line data)' },
    { label: 'Status', value: clean(p.STATUS) ? title(clean(p.STATUS)!) : null },
    { label: 'Type', value: clean(p.TYPE) ? title(clean(p.TYPE)!) : null },
    { label: 'From / to', value: [s1 || '?', s2 || '?'].join(' → ') },
  ];
  return {
    kind: 'transmission', id: String(p.OBJECTID), title: name || `${kv ? kv + ' kV ' : ''}transmission line`,
    metrics: [], ...base, properties: p,
    accent: txColor(kv),
    headline: kv ? `${kv} kV${Number(p.INFERRED) ? ' (from voltage class)' : ''}` : undefined,
    rows, badges: [{ label: 'HIFLD', href: 'https://hifld-geoplatform.hub.arcgis.com/' }], explainer: EXPLAIN.transmission,
  };
}

export function buildSubstationCard(p: any, base: Base): InspectedFeature {
  const max = Number(p.MAX_VOLT ?? p.VOLTAGE) || 0, min = Number(p.MIN_VOLT) || 0;
  const name = clean(p.NAME);
  const loc = [clean(p.CITY), clean(p.COUNTY) ? `${title(clean(p.COUNTY)!)} Co.` : null, clean(p.STATE)].filter(Boolean).map(s => s!.length > 3 && s === s!.toUpperCase() ? title(s!) : s).join(', ');
  return {
    kind: 'substation', id: String(p.OBJECTID ?? p.NAME), title: name && !isPlaceholder(name) ? title(name) : 'Unnamed substation',
    metrics: [], ...base, properties: p, accent: txColor(max || 69),
    headline: max ? (min && min !== max ? `${max} / ${min} kV` : `${max} kV`) : undefined,
    rows: [
      { label: 'Operator', value: null, hint: 'Not in the HIFLD substation layer' },
      { label: 'Name', value: name },
      { label: 'Ref', value: p.OBJECTID != null ? `HIFLD ${p.OBJECTID}` : null },
      { label: 'Voltage', value: max ? `${max} kV max${min ? ` · ${min} kV min` : ''}` : null },
      { label: 'Lines', value: p.LINES != null && Number(p.LINES) >= 0 ? String(p.LINES) : null },
      { label: 'Frequency', value: '60 Hz', hint: 'U.S. AC grid nominal (inferred)' },
      { label: 'Status', value: clean(p.STATUS) ? title(clean(p.STATUS)!) : null },
      { label: 'Location', value: loc || null },
    ],
    badges: [{ label: 'HIFLD', href: 'https://hifld-geoplatform.hub.arcgis.com/' }], explainer: EXPLAIN.substation,
  };
}

const FUEL_KEYS: [string, string][] = [['Sol_MW', 'Solar'], ['Wnd_MW', 'Wind'], ['Hydro_MW', 'Hydro'], ['Ps_MW', 'Pumped storage'], ['Nuc_MW', 'Nuclear'],
  ['Ng_MW', 'Gas'], ['Coal_MW', 'Coal'], ['Pet_MW', 'Oil'], ['Bat_MW', 'Battery'], ['Geo_MW', 'Geothermal'], ['Bio_MW', 'Biomass'], ['Oth_MW', 'Other']];

export function buildPlantCard(p: any, base: Base, nearby: any[] = []): InspectedFeature {
  const mw = Number(p.capacityMW ?? p.Maximum_output_MW) || 0;
  const type = p.plantType || 'Other';
  const mix = FUEL_KEYS.map(([k, l]) => [l, Number(p[k]) || 0] as [string, number]).filter(([, v]) => v > 0);
  const others = nearby.filter(n => String(n.id) !== String(p.id));
  const items: CardListItem[] = others.slice(0, 3).map(n => ({ name: n.Plant_Name || n.name, value: fmtMW(Number(n.capacityMW) || 0), dot: fuelColor(n.plantType), sub: n.plantType }));
  const sections: CardSection[] = [];
  if (items.length) sections.push({ title: 'Nearby plants', items, more: Math.max(0, others.length - 3) });
  return {
    kind: 'plant', id: String(p.id), title: p.Plant_Name || p.name || 'Power plant', metrics: [], ...base, properties: p,
    accent: fuelColor(type), headline: fmtMW(mw), tag: { label: type, color: fuelColor(type) },
    rows: [
      { label: 'Status', value: clean(p.status) ? String(p.status).toLowerCase() : 'operating' },
      { label: 'Operator', value: clean(p.Utility) },
      { label: 'Technology', value: clean(p.Tech) ? String(p.Tech).replace(/;\s*$/, '').replace(/;\s*/g, ' · ') : null },
      { label: 'Fuel mix', value: mix.length > 1 ? mix.map(([l, v]) => `${l} ${fmtMW(v)}`).join(' · ') : null },
      { label: 'Nameplate', value: p.Nameplate ? fmtMW(Number(p.Nameplate)) : null },
      { label: 'Location', value: [clean(p.City), clean(p.state)].filter(Boolean).join(', ') || null },
    ],
    badges: [{ label: 'EIA-860M', href: 'https://www.eia.gov/electricity/data/eia860m/' }],
    explainer: EXPLAIN.plant, sections,
  };
}

export function buildDataCenterCard(p: any, base: Base): InspectedFeature {
  const mw = Number(p.capacity_mw ?? p.powerDrawMW) || 0;
  const status = clean(p.status);
  const srcs: { label: string; href?: string }[] = [];
  try {
    const s = typeof p.sources === 'string' ? JSON.parse(p.sources) : p.sources;
    if (Array.isArray(s)) s.slice(0, 2).forEach((x: any) => srcs.push({ label: x.label || 'Source', href: x.url && x.url !== '#' ? x.url : undefined }));
  } catch { /* ignore */ }
  if (!srcs.length) srcs.push({ label: 'TPL research' });
  return {
    kind: 'dataCenter', id: String(p.slug || p.id || p.name), title: p.name || 'Data center', metrics: [], ...base, properties: p,
    accent: '#7DF3FF', headline: mw ? fmtMW(mw) : undefined,
    tag: { label: p.type || (p.ai_focused === true || p.ai_focused === 'true' ? 'AI campus' : 'Data center'), color: '#7DF3FF' },
    rows: [
      { label: 'Operator', value: clean(p.operator) },
      { label: 'Status', value: status ? status.replace(/_/g, ' ') : null },
      { label: 'Location', value: [clean(p.city), clean(p.state)].filter(Boolean).join(', ') || null },
      { label: 'Investment', value: p.investment_usd ? `$${(Number(p.investment_usd) / 1e9).toFixed(1)}B` : null },
      { label: 'Community deal', value: clean(p.cba_status) ? String(p.cba_status).replace(/_/g, ' ') : null },
    ],
    badges: srcs, explainer: EXPLAIN.dataCenter,
  };
}

export interface WaterEnrich {
  hydroPlants: any[]; items: Record<string, { kind: string; hydro: any[]; hydroCount: number; hydroMW: number; psMW: number; basins: any[]; lenKm: number }>;
}
let waterPromise: Promise<WaterEnrich> | null = null;
export const loadWaterEnrich = () => (waterPromise ||= fetch('/data/water/water-enrich.json').then(r => r.json()));

export interface Gauge { site: string; code: string; cfs: number | null; time: string | null; km: number; onRiver?: boolean }
/** Live nearest USGS stream gauge (discharge, parameter 00060) around a point. Public NWIS IV service, CORS-enabled. */
export async function fetchNearestGauge([lon, lat]: [number, number], riverName?: string): Promise<Gauge | null> {
  const d = 0.35;
  const url = `https://waterservices.usgs.gov/nwis/iv/?format=json&bBox=${(lon - d).toFixed(3)},${(lat - d).toFixed(3)},${(lon + d).toFixed(3)},${(lat + d).toFixed(3)}&parameterCd=00060&siteStatus=active`;
  const r = await fetch(url);
  if (!r.ok) return null;
  const j = await r.json();
  let best: Gauge | null = null;
  const all: any[] = j?.value?.timeSeries || [];
  // Prefer a gauge on the clicked river itself (site name contains the river name), else the nearest one
  const key = (riverName || '').toUpperCase().replace(/\s+(RIVER|CREEK|LAKE)$/, '').trim();
  const onRiver = key.length >= 3 ? all.filter(ts => String(ts.sourceInfo?.siteName || '').toUpperCase().includes(key + ' R')) : [];
  for (const ts of (onRiver.length ? onRiver : all)) {
    const g = ts.sourceInfo?.geoLocation?.geogLocation;
    if (!g) continue;
    const kx = 111.32 * Math.cos(lat * Math.PI / 180);
    const km = Math.hypot((g.longitude - lon) * kx, (g.latitude - lat) * 110.57);
    const v = ts.values?.[0]?.value?.[0];
    const cfs = v && Number(v.value) > -999 ? Number(v.value) : null;
    if (!best || km < best.km) best = { site: ts.sourceInfo.siteName, code: ts.sourceInfo.siteCode?.[0]?.value, cfs, time: v?.dateTime || null, km: Math.round(km * 10) / 10, onRiver: onRiver.length > 0 };
  }
  return best;
}

const STRESS_COLOR: Record<string, string> = { Low: '#2C4A5E', 'Low-Medium': '#4A6178', Medium: '#8C7D52', High: '#C4823A', 'Extremely High': '#C4522A' };

export function buildWaterCard(p: any, layer: 'lake' | 'river', base: Base, enrich?: WaterEnrich | null, gauge?: Gauge | null | 'loading'): InspectedFeature {
  const key = (layer === 'lake' ? 'l' : 'r') + p.ne_id;
  const e = enrich?.items?.[key];
  const name = p.name || p.label || (layer === 'lake' ? 'Lake' : 'River');
  const basins = e?.basins || [];
  const worst = [...basins].sort((a, b) => Number(b[3]) - Number(a[3]))[0];
  const sections: CardSection[] = [];
  sections.push({
    title: 'Water stress · WRI Aqueduct 4.0',
    rows: basins.length ? basins.slice(0, 4).map(b => ({ label: String(b[1]), value: `${b[2]} · ${b[3]}%`, hint: `${b[0]} · depletion ${b[4]}` })) : [{ label: 'Basin', value: null }],
    more: Math.max(0, basins.length - 4),
  });
  const hy: CardListItem[] = (e?.hydro || []).slice(0, 5).map(h => ({
    name: h[1], value: fmtMW((h[2] || 0) + (h[3] || 0)), dot: PLANT_TECH_COLORS.Hydro,
    sub: `${h[3] ? `pumped storage ${fmtMW(h[3])} · ` : ''}${h[4]} km · ${h[5] || ''}`,
  }));
  sections.push({
    title: `Hydro within ${5} km · EIA-860`, items: hy, more: Math.max(0, (e?.hydroCount || 0) - 5),
    note: hy.length ? undefined : 'No EIA-860 hydro plant within 5 km of this water body.',
  });
  sections.push({
    title: 'Stream flow · USGS NWIS (live)',
    rows: gauge === 'loading' ? [{ label: 'Nearest gauge', value: 'loading…' }]
      : gauge ? [
        { label: 'Gauge', value: `${gauge.site} (${gauge.code})` },
        { label: 'Discharge', value: gauge.cfs != null ? `${gauge.cfs.toLocaleString()} cfs` : null },
        { label: 'Reading', value: gauge.time ? new Date(gauge.time).toLocaleString() : null },
        { label: 'Distance', value: `${gauge.km} km from click` },
        { label: 'Match', value: gauge.onRiver ? 'gauge on this river' : 'nearest gauge (may be a tributary)' },
      ] : [{ label: 'Nearest gauge', value: null, hint: 'No active USGS discharge gauge within ~35 km, or the service did not answer' }],
  });
  return {
    kind: 'water', id: key, title: name, metrics: [], ...base, properties: p,
    accent: '#3A8DB8',
    headline: layer === 'lake' ? 'Lake / reservoir' : `River${e?.lenKm ? ` · ${Math.round(e.lenKm).toLocaleString()} km mapped` : ''}`,
    tag: worst ? { label: `Basin stress: ${worst[2]}`, color: STRESS_COLOR[worst[2]] || '#444' } : undefined,
    rows: [
      { label: 'Hydro plants', value: e ? String(e.hydroCount) : null },
      { label: 'Hydro MW', value: e && e.hydroMW ? fmtMW(e.hydroMW) : (e ? '0 MW' : null) },
      { label: 'Pumped stor.', value: e && e.psMW ? fmtMW(e.psMW) : null },
      { label: 'Wikidata', value: p.wikidataid || null },
    ],
    badges: [
      { label: 'Natural Earth', href: 'https://www.naturalearthdata.com/' },
      { label: 'WRI Aqueduct', href: 'https://www.wri.org/aqueduct' },
      { label: 'EIA-860', href: 'https://www.eia.gov/electricity/data/eia860/' },
      { label: 'USGS NWIS', href: gauge && gauge !== 'loading' ? `https://waterdata.usgs.gov/monitoring-location/${gauge.code}/` : 'https://waterdata.usgs.gov/' },
    ],
    explainer: EXPLAIN.water, sections,
  };
}

/** Basin card (water-stress map): Aqueduct attributes + EIA hydro plants inside the basin polygon. */
export function hydroInBasin(enrich: WaterEnrich, geom: any): any[] {
  const polys = geom?.type === 'Polygon' ? [geom.coordinates] : geom?.type === 'MultiPolygon' ? geom.coordinates : [];
  const pip = (x: number, y: number, ring: number[][]) => { let ins = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const [xi, yi] = ring[i], [xj, yj] = ring[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) ins = !ins; } return ins; };
  return enrich.hydroPlants.filter(h => polys.some((poly: any) => pip(h[4], h[5], poly[0]))).sort((a, b) => (b[2] + b[3]) - (a[2] + a[3]));
}

/** Open a water-body card: renders immediately, then fills in the enrichment file and the live USGS gauge. */
export function inspectWater(
  map: any, f: any, lngLat: { lng: number; lat: number },
  setInspected: (v: InspectedFeature | null | ((p: InspectedFeature | null) => InspectedFeature | null)) => void,
  reqRef: { current: number },
) {
  const layer: 'lake' | 'river' = String(f.layer?.id || '').includes('lake') ? 'lake' : 'river';
  const props = f.properties || {};
  const ll: [number, number] = [lngLat.lng, lngLat.lat];
  const my = ++reqRef.current;
  let enrich: WaterEnrich | null = null; let gauge: Gauge | null | 'loading' = 'loading';
  const render = () => {
    if (reqRef.current !== my) return;
    const pt = map.project(ll);
    setInspected(buildWaterCard(props, layer, { lngLat: ll, screenPoint: { x: pt.x, y: pt.y }, pinned: true }, enrich, gauge));
  };
  render();
  loadWaterEnrich().then(e => { enrich = e; render(); }).catch(() => render());
  fetchNearestGauge(ll, layer === 'river' ? (props.name || props.label) : undefined).then(g => { gauge = g; render(); }).catch(() => { gauge = null; render(); });
}
