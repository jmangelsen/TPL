import { asLines, asPolygons, boundsOf, firstPoint, pointFrame, type LngLatBounds } from './geometry';
import { sourceLabel, sourceUrl } from './sources';
import { OUTAGE_BANNER_THRESHOLDS, type BannerKind } from './thresholds';
import { formatMountainTime, isExpired, isStale } from './time';
import type { BannerEvent, LiveFeature, LiveFeatureProps, LiveFeed, LiveSnapshot } from './types';

export interface RankedSnapshot {
  /** Events that already meet a threshold. NWS alerts that still need a line test are separate. */
  ready: BannerEvent[];
  pendingNws: BannerEvent[];
}

interface FeedView {
  label: string;
  fetchedAt: string | null;
  stale: boolean;
  /** Poll interval from the envelope. Fast feeds (30 minutes or less) also use the 30-minute clock. */
  refreshSeconds: number | null;
  features: LiveFeature[];
}

const num = (value: unknown): number | null => {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) return Number(value);
  return null;
};

const lower = (value: unknown): string => String(value ?? '').trim().toLowerCase();

function prettyName(name: string): string {
  const cleaned = name.replace(/\s+-\s+\(([^)]+)\)/g, ' ($1)').replace(/\s+/g, ' ').trim();
  if (!cleaned) return cleaned;
  const titled = cleaned.toLowerCase().replace(/\b([a-z])/g, (m) => m.toUpperCase());
  return titled
    .replace(/\b(Of|And|The|For)\b/g, (m) => m.toLowerCase())
    .replace(/\(([a-z]{2})\)/gi, (_, s: string) => `(${s.toUpperCase()})`);
}

function formatCustomers(n: number): string {
  return Math.round(n).toLocaleString('en-US');
}

function formatPct(fraction: number): string {
  const pct = fraction * 100;
  if (pct >= 10) return `${Math.round(pct)}%`;
  return `${pct.toFixed(1)}%`;
}

function featureId(feature: LiveFeature, fallback: string): string {
  const fromProps = feature.properties?.id;
  if (fromProps) return String(fromProps);
  if (feature.id != null && feature.id !== '') return String(feature.id);
  return fallback;
}

function latestIso(current: string | null, next: string | null | undefined): string | null {
  if (!next) return current;
  const t = Date.parse(next);
  if (!Number.isFinite(t)) return current;
  if (!current) return next;
  return t > Date.parse(current) ? next : current;
}

/** Count a number only when the feed's *_known flag is 1. A missing flag is not a zero and not a count. */
function knownNum(props: LiveFeatureProps, flag: keyof LiveFeatureProps, valueKey: keyof LiveFeatureProps): number | null {
  if (Number(props[flag]) !== 1) return null;
  return num(props[valueKey]);
}

function viewFeed(feed: LiveFeed | undefined): FeedView | null {
  if (!feed || feed.skipped) return null;
  const features = Array.isArray(feed.features) ? feed.features : [];
  if (feed.ok === false && features.length === 0) return null;
  return {
    label: feed.label || '',
    fetchedAt: feed.fetched_at ?? null,
    stale: feed.stale === true,
    refreshSeconds: typeof feed.refresh_seconds === 'number' ? feed.refresh_seconds : null,
    features,
  };
}

function eventStale(feed: FeedView, updatedAt: string | null, status: string, now: number): boolean {
  if (feed.stale || status === 'stale') return true;
  const fast = feed.refreshSeconds != null && feed.refreshSeconds > 0 && feed.refreshSeconds <= OUTAGE_BANNER_THRESHOLDS.staleAfterMs / 1000;
  if (fast) return isStale(updatedAt || feed.fetchedAt, now);
  return !updatedAt && !feed.fetchedAt;
}

function labelFor(sourceId: string, feed: FeedView): string {
  const named = sourceLabel(sourceId);
  if (named) return named;
  if (feed.label) return feed.label;
  return sourceId || 'Source not named';
}

function explicitReportedLine(props: LiveFeatureProps, geometry: GeoJSON.Geometry | null | undefined): boolean {
  const facility = lower(props.reported_facility);
  if (facility === 'transmission_line' || facility === 'line' || facility === 'facility') return true;
  if (props.line_outage === true) return true;
  const precision = lower(props.precision);
  const lines = asLines(geometry);
  return lines.length > 0 && (precision === 'line' || precision === 'transmission');
}

function reportedObjectIds(props: LiveFeatureProps): number[] {
  const raw = props.hifld_object_ids;
  if (!Array.isArray(raw)) return [];
  return raw.map((id) => Number(id)).filter((id) => Number.isFinite(id));
}

interface AreaBucket {
  id: string;
  kind: BannerKind;
  name: string;
  state: string | null;
  customersOut: number;
  customersServed: number | null;
  polygons: GeoJSON.Polygon[];
  reportedLines: GeoJSON.LineString[];
  reportedObjectIds: number[];
  updatedAt: string | null;
  sourceId: string;
  sourceUrl: string;
  places: string[];
  staleStatus: boolean;
  feed: FeedView;
}

function emptyBucket(id: string, kind: BannerKind, name: string, feed: FeedView): AreaBucket {
  return {
    id, kind, name, state: null, customersOut: 0, customersServed: null,
    polygons: [], reportedLines: [], reportedObjectIds: [], updatedAt: null,
    sourceId: '', sourceUrl: '', places: [], staleStatus: false, feed,
  };
}

function absorbOutage(bucket: AreaBucket, feature: LiveFeature) {
  const props = feature.properties || {};
  const out = knownNum(props, 'customers_known', 'customers_out');
  const served = knownNum(props, 'served_known', 'customers_served');
  if (out != null) bucket.customersOut += Math.max(0, out);
  if (served != null && served > (bucket.customersServed ?? 0)) bucket.customersServed = served;
  bucket.polygons.push(...asPolygons(feature.geometry));
  if (explicitReportedLine(props, feature.geometry)) bucket.reportedLines.push(...asLines(feature.geometry));
  bucket.reportedObjectIds.push(...reportedObjectIds(props));
  bucket.updatedAt = latestIso(bucket.updatedAt, props.updated_at);
  if (!bucket.sourceId && props.source) bucket.sourceId = props.source;
  const url = sourceUrl(props.source_url);
  if (url) bucket.sourceUrl = url;
  const place = props.region_name?.trim();
  if (place && !bucket.places.includes(place)) bucket.places.push(place);
  if (lower(props.status) === 'stale') bucket.staleStatus = true;
}

function placeList(places: string[]): string {
  if (!places.length) return '';
  if (places.length <= 2) return places.join(' · ');
  return `${places.slice(0, 2).join(' · ')} · +${places.length - 2} more`;
}

function outageCopy(bucket: AreaBucket, pct: number | null): { title: string; detail: string } {
  const who = prettyName(bucket.name) || 'Utility';
  const count = formatCustomers(bucket.customersOut);
  const share = pct != null ? formatPct(pct) : null;
  let title = `${count} customers out · ${who}`;
  if (share && bucket.customersOut < OUTAGE_BANNER_THRESHOLDS.customersOutAbsolute) {
    title = `${share} of ${who} customers out`;
  } else if (share) {
    title = `${count} customers out · ${share} of ${who}`;
  }
  return { title, detail: placeList(bucket.places) || who };
}

function stateCopy(bucket: AreaBucket): { title: string; detail: string } {
  const state = bucket.name;
  return {
    title: `${formatCustomers(bucket.customersOut)} customers out · ${state}`,
    detail: placeList(bucket.places) || state,
  };
}

function finishArea(bucket: AreaBucket, title: string, detail: string, rank: number, pct: number | null, now: number): BannerEvent {
  const asOf = bucket.updatedAt || bucket.feed.fetchedAt;
  return {
    id: bucket.id,
    kind: bucket.kind,
    rank,
    title,
    detail,
    note: null,
    sourceId: bucket.sourceId || bucket.feed.label || 'outages',
    sourceLabel: labelFor(bucket.sourceId, bucket.feed),
    sourceUrl: bucket.sourceUrl,
    updatedAt: asOf,
    asOfLabel: formatMountainTime(asOf),
    stale: bucket.staleStatus || eventStale(bucket.feed, bucket.updatedAt, '', now),
    areas: bucket.polygons,
    reportedLines: bucket.reportedLines,
    reportedObjectIds: [...new Set(bucket.reportedObjectIds)],
    fit: boundsOf(bucket.polygons),
    pendingHighVoltage: false,
    customersOut: bucket.customersOut,
    pctOut: pct,
  };
}

function utilityKey(props: LiveFeatureProps): string {
  const id = props.utility_id?.trim();
  if (id && id !== 'unknown') return `id:${id}`;
  const name = props.utility_name?.trim().toLowerCase();
  if (name) return `name:${name}`;
  return '';
}

function utilityName(props: LiveFeatureProps): string {
  return props.utility_name?.trim() || props.region_name?.trim() || 'Utility';
}

function stateKey(props: LiveFeatureProps): string {
  const state = props.state?.trim();
  if (!state) return '';
  return state.length === 2 ? state.toUpperCase() : state;
}

function fitForFeature(feature: LiveFeature): LngLatBounds | null {
  const polygons = asPolygons(feature.geometry);
  const area = boundsOf(polygons);
  if (area) return area;
  const lines = asLines(feature.geometry);
  const lineFit = boundsOf(lines);
  if (lineFit) return lineFit;
  const point = firstPoint(feature.geometry);
  if (point) return pointFrame(point[0], point[1]);
  return null;
}

function baseEvent(
  partial: Omit<BannerEvent, 'asOfLabel' | 'stale' | 'updatedAt'> & { updatedAt: string | null },
  feed: FeedView,
  status: string,
  now: number,
): BannerEvent {
  const asOf = partial.updatedAt || feed.fetchedAt;
  return {
    ...partial,
    updatedAt: asOf,
    asOfLabel: formatMountainTime(asOf),
    stale: eventStale(feed, partial.updatedAt, status, now),
  };
}

function rankOutages(feed: FeedView, now: number): BannerEvent[] {
  const utilities = new Map<string, AreaBucket>();
  const states = new Map<string, AreaBucket>();
  for (const feature of feed.features) {
    const props = feature.properties || {};
    if (lower(props.type) !== 'outage') continue;
    if (lower(props.status) === 'error' || lower(props.status) === 'no data') continue;
    const uKey = utilityKey(props);
    if (uKey) {
      const bucket = utilities.get(uKey) ?? emptyBucket(`outage:utility:${uKey}`, 'outage', utilityName(props), feed);
      absorbOutage(bucket, feature);
      const state = stateKey(props);
      if (state) bucket.state = state;
      utilities.set(uKey, bucket);
    }
    const sKey = stateKey(props);
    if (sKey) {
      const bucket = states.get(sKey) ?? emptyBucket(`outage:state:${sKey}`, 'outage', sKey.length === 2 ? sKey : prettyName(sKey), feed);
      absorbOutage(bucket, feature);
      states.set(sKey, bucket);
    }
  }

  const events: BannerEvent[] = [];
  const majorUtilityByState = new Map<string, number>();
  for (const bucket of utilities.values()) {
    const served = bucket.customersServed;
    const pct = served && served > 0 ? bucket.customersOut / served : null;
    const major = bucket.customersOut >= OUTAGE_BANNER_THRESHOLDS.customersOutAbsolute
      || (pct != null && pct >= OUTAGE_BANNER_THRESHOLDS.customersOutFraction);
    if (!major) continue;
    const boost = Math.min(
      OUTAGE_BANNER_THRESHOLDS.outageRankBoostCap,
      bucket.customersOut / 5_000,
    );
    const copy = outageCopy(bucket, pct);
    events.push(finishArea(bucket, copy.title, copy.detail, OUTAGE_BANNER_THRESHOLDS.rank.outage + boost, pct, now));
    if (bucket.state) {
      majorUtilityByState.set(bucket.state, (majorUtilityByState.get(bucket.state) ?? 0) + bucket.customersOut);
    }
  }
  for (const bucket of states.values()) {
    if (bucket.customersOut < OUTAGE_BANNER_THRESHOLDS.customersOutAbsolute) continue;
    const already = majorUtilityByState.get(bucket.id.replace('outage:state:', '')) ?? 0;
    if (Math.abs(already - bucket.customersOut) < 1) continue;
    const copy = stateCopy(bucket);
    events.push(finishArea(
      bucket,
      copy.title,
      copy.detail,
      OUTAGE_BANNER_THRESHOLDS.rank.outage + Math.min(OUTAGE_BANNER_THRESHOLDS.outageRankBoostCap, bucket.customersOut / 5_000),
      null,
      now,
    ));
  }
  return events;
}

function rankPSPS(feed: FeedView, now: number): BannerEvent[] {
  if (!OUTAGE_BANNER_THRESHOLDS.pspsIsMajor) return [];
  const events: BannerEvent[] = [];
  for (const feature of feed.features) {
    const props = feature.properties || {};
    if (lower(props.type) !== 'psps') continue;
    if (lower(props.status) === 'error' || lower(props.status) === 'no data') continue;
    if (isExpired(props.expires_at, now)) continue;
    const who = prettyName(props.utility_name || '') || labelFor(props.source || '', feed);
    const where = props.region_name?.trim() || '';
    const reported = explicitReportedLine(props, feature.geometry);
    const customers = knownNum(props, 'customers_known', 'customers_out');
    events.push(baseEvent({
      id: featureId(feature, `psps:${events.length}`),
      kind: 'psps',
      rank: OUTAGE_BANNER_THRESHOLDS.rank.psps,
      title: `PSPS · ${who}`,
      detail: where || props.psps_status || 'Public safety power shutoff',
      note: props.psps_status || null,
      sourceId: props.source || 'psps',
      sourceLabel: labelFor(props.source || '', feed),
      sourceUrl: sourceUrl(props.source_url),
      updatedAt: props.updated_at || props.started_at || null,
      areas: asPolygons(feature.geometry),
      reportedLines: reported ? asLines(feature.geometry) : [],
      reportedObjectIds: reportedObjectIds(props),
      fit: fitForFeature(feature),
      pendingHighVoltage: false,
      customersOut: customers,
      pctOut: knownNum(props, 'pct_known', 'pct_out'),
    }, feed, lower(props.status), now));
  }
  return events;
}

function rankNws(feed: FeedView, now: number): BannerEvent[] {
  const allowed = new Set<string>(OUTAGE_BANNER_THRESHOLDS.nwsSeverities);
  const events: BannerEvent[] = [];
  for (const feature of feed.features) {
    const props = feature.properties || {};
    if (lower(props.type) !== 'alert' || lower(props.source) !== 'nws') continue;
    if (lower(props.status) === 'error') continue;
    const severity = lower(props.nws_severity);
    if (!allowed.has(severity)) continue;
    if (isExpired(props.expires_at, now)) continue;
    const areas = asPolygons(feature.geometry);
    if (!areas.length) continue;
    const eventName = (props.event || 'Weather alert').toLowerCase();
    const severityLabel = severity.charAt(0).toUpperCase() + severity.slice(1);
    events.push(baseEvent({
      id: featureId(feature, `nws:${events.length}`),
      kind: 'nws',
      rank: severity === 'extreme' ? OUTAGE_BANNER_THRESHOLDS.rank.nwsExtreme : OUTAGE_BANNER_THRESHOLDS.rank.nwsSevere,
      title: `${severityLabel} ${eventName}`,
      detail: props.region_name || props.headline || '',
      note: props.headline || null,
      sourceId: 'nws',
      sourceLabel: labelFor('nws', feed),
      sourceUrl: sourceUrl(props.source_url),
      updatedAt: props.updated_at || props.started_at || null,
      areas,
      reportedLines: [],
      reportedObjectIds: [],
      fit: boundsOf(areas),
      pendingHighVoltage: true,
      customersOut: null,
      pctOut: null,
    }, feed, lower(props.status), now));
  }
  return events;
}

function stressIsEmergency(props: LiveFeatureProps): boolean {
  if (Number(props.ranking_excluded) === 1) return false;
  const level = lower(props.stress_level || props.severity);
  return (OUTAGE_BANNER_THRESHOLDS.baEmergencySeverities as readonly string[]).includes(level);
}

function rankStress(feed: FeedView, now: number): BannerEvent[] {
  const events: BannerEvent[] = [];
  for (const feature of feed.features) {
    const props = feature.properties || {};
    if (lower(props.type) !== 'stress') continue;
    if (lower(props.status) === 'error' || lower(props.status) === 'no data') continue;
    if (!stressIsEmergency(props)) continue;
    const code = props.ba_code?.trim() || props.region_id?.trim() || '';
    const name = props.ba_name?.trim() || props.region_name?.trim() || code || 'Balancing authority';
    const demand = knownNum(props, 'demand_known', 'demand_mw');
    const pct = knownNum(props, 'pct_known', 'pct_of_peak');
    const bits = [
      code,
      demand != null ? `${formatCustomers(demand)} MW demand` : '',
      pct != null ? `${formatPct(pct)} of prior-year peak` : '',
    ].filter(Boolean);
    const areas = asPolygons(feature.geometry);
    const point = firstPoint(feature.geometry);
    events.push(baseEvent({
      id: featureId(feature, `stress:${code || events.length}`),
      kind: 'stress',
      rank: OUTAGE_BANNER_THRESHOLDS.rank.baEmergency,
      title: `${name} grid emergency`,
      detail: bits.join(' · '),
      note: props.iso_detail || null,
      sourceId: props.source || 'tpl_stress',
      sourceLabel: labelFor(props.source || 'tpl_stress', feed),
      sourceUrl: sourceUrl(props.source_url),
      updatedAt: props.updated_at || null,
      areas,
      reportedLines: [],
      reportedObjectIds: [],
      fit: boundsOf(areas) || (point ? pointFrame(point[0], point[1]) : null),
      pendingHighVoltage: false,
      customersOut: null,
      pctOut: null,
    }, feed, lower(props.status), now));
  }
  return events;
}

function sortEvents(events: BannerEvent[]): BannerEvent[] {
  return [...events].sort((a, b) => {
    if (b.rank !== a.rank) return b.rank - a.rank;
    return (b.customersOut ?? 0) - (a.customersOut ?? 0);
  });
}

/** Turn a snapshot into ranked major events. A quiet, failed, or unrecognized snapshot yields nothing. */
export function rankSnapshot(snapshot: LiveSnapshot | null | undefined, now = Date.now()): RankedSnapshot {
  if (!snapshot?.feeds) return { ready: [], pendingNws: [] };
  const outages = viewFeed(snapshot.feeds.outages);
  const psps = viewFeed(snapshot.feeds.psps);
  const stress = viewFeed(snapshot.feeds.stress);
  const alerts = viewFeed(snapshot.feeds.alerts);
  const ready = [
    ...(outages ? rankOutages(outages, now) : []),
    ...(psps ? rankPSPS(psps, now) : []),
    ...(stress ? rankStress(stress, now) : []),
  ];
  const pendingNws = alerts ? rankNws(alerts, now) : [];
  return { ready: sortEvents(ready), pendingNws: sortEvents(pendingNws) };
}

export function mergeRanked(ready: BannerEvent[], confirmedNws: BannerEvent[]): BannerEvent[] {
  return sortEvents([...ready, ...confirmedNws]);
}
