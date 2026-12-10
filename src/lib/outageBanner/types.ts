import type { BannerKind } from './thresholds';

/** Keys on GET /api/live/snapshot. Fires and drought are carried and ignored by the banner. */
export const LIVE_FEED_KEYS = ['outages', 'alerts', 'fires', 'psps', 'drought', 'stress'] as const;
export type LiveFeedKey = (typeof LIVE_FEED_KEYS)[number];

/**
 * One feed as publicFeed() returns it: a FeatureCollection plus the cache envelope.
 * `stale`, `ok`, `skipped`, and `fetched_at` come from the server. They are not recomputed here.
 */
export interface LiveFeed {
  type?: string;
  features: LiveFeature[];
  feed?: string;
  label?: string;
  fetched_at?: string | null;
  ok?: boolean;
  skipped?: boolean;
  stale?: boolean;
  error?: string | null;
  attribution?: string;
  license?: string;
  refresh_seconds?: number;
  cadence_note?: string;
  coverage_note?: string;
}

/** GET /api/live/snapshot. */
export interface LiveSnapshot {
  generated_at?: string | null;
  feeds: Partial<Record<LiveFeedKey, LiveFeed>>;
}

export interface LiveFeature {
  type?: string;
  id?: string | number;
  geometry?: GeoJSON.Geometry | null;
  properties?: LiveFeatureProps | null;
}

/**
 * Flat properties the live fetchers write.
 * `reported_facility`, `line_outage`, and `hifld_object_ids` are optional.
 * The current feeds do not set them. A named transmission outage would.
 */
export interface LiveFeatureProps {
  id?: string;
  source?: string;
  type?: string;
  severity?: string;
  nws_severity?: string | null;
  customers_out?: number | null;
  customers_served?: number | null;
  customers_known?: number | null;
  served_known?: number | null;
  pct_out?: number | null;
  pct_known?: number | null;
  demand_known?: number | null;
  precision?: string | null;
  region_kind?: string | null;
  region_id?: string | null;
  region_name?: string | null;
  state?: string | null;
  utility_id?: string | null;
  utility_name?: string | null;
  event?: string | null;
  headline?: string | null;
  cause?: string | null;
  started_at?: string | null;
  updated_at?: string | null;
  expires_at?: string | null;
  source_url?: string | null;
  status?: string | null;
  psps_status?: string | null;
  circuit?: string | null;
  stress_level?: string | null;
  ba_code?: string | null;
  ba_name?: string | null;
  demand_mw?: number | null;
  pct_of_peak?: number | null;
  prior_year_peak_mw?: number | null;
  iso_notice?: string | null;
  iso_detail?: string | null;
  ranking_excluded?: number | null;
  reported_facility?: string | null;
  hifld_object_ids?: number[] | null;
  line_outage?: boolean | null;
}

export interface BannerEvent {
  id: string;
  kind: BannerKind;
  rank: number;
  title: string;
  detail: string;
  note: string | null;
  sourceId: string;
  sourceLabel: string;
  sourceUrl: string;
  updatedAt: string | null;
  asOfLabel: string;
  stale: boolean;
  /** Polygons used to test and paint transmission lines. Points are not included. */
  areas: GeoJSON.Polygon[];
  /** Line geometries the source itself named. Painted as reported out. */
  reportedLines: GeoJSON.LineString[];
  reportedObjectIds: number[];
  /** Southwest / northeast. Null when the feed has no location. */
  fit: [[number, number], [number, number]] | null;
  /** NWS alerts stay off the strip until a high-voltage line intersects the polygon. */
  pendingHighVoltage: boolean;
  customersOut: number | null;
  pctOut: number | null;
}
