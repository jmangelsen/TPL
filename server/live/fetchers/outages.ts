import { OUTAGE_COVERAGE_NOTE, LIVE_SOURCES } from "../../../src/lib/liveCatalog.ts";
import { UTILITY_FEED_EIA_IDS } from "../baCrosswalk.ts";
import { queryArcGis } from "../arcgis.ts";
import {
  emptyCollection,
  envelopeFrom,
  readEnvelope,
  writeEnvelope,
  type FeatureCollection,
  type GeoFeature,
  type GeoGeometry,
} from "../cache.ts";
import { fetchJson } from "../http.ts";
import { isoNow, normalizeGeometry, parseTime, positiveOrNull } from "../geometry.ts";

const ODIN_URL = "https://odin.ornl.gov/odi/map?scale=NATIVE";
const XCEL_LAYER = "https://emcs-gis.esriemcs.com/arcgis/rest/services/Xcel/XcelOutage/MapServer/3";
const PGE_LAYERS = [
  "https://ags.pge.esriemcs.com/arcgis/rest/services/43/outages/MapServer/5",
  "https://ags.pge.esriemcs.com/arcgis/rest/services/43/outages/MapServer/4",
];

function outageSeverity(pct: number | null, customers: number | null): string {
  if (pct == null) return customers != null ? "minor" : "minor";
  if (pct >= 0.15) return "emergency";
  if (pct >= 0.05) return "severe";
  if (pct >= 0.01) return "moderate";
  return "minor";
}

function outageProps(fields: Record<string, unknown>): Record<string, unknown> {
  return {
    type: "outage",
    customers_out: fields.customers_out ?? null,
    customers_served: fields.customers_served ?? null,
    customers_known: fields.customers_out == null ? 0 : 1,
    served_known: fields.customers_served == null ? 0 : 1,
    pct_out: fields.pct_out ?? null,
    pct_known: fields.pct_out == null ? 0 : 1,
    precision: fields.precision,
    status: "fresh",
    coverage_note: OUTAGE_COVERAGE_NOTE,
    ...fields,
  };
}

interface OdinOutage {
  county?: string;
  metersOut?: number;
  metersServed?: number;
  outageKind?: string;
  state?: string;
  stateName?: string;
  utilityId?: string;
  utilityName?: string;
}

interface OdinArea {
  countyName?: string;
  feature?: { type?: string; coordinates?: unknown };
  id?: string;
  stateName?: string;
  outageType?: string;
  outages?: OdinOutage[];
}

function coordinateDepth(value: unknown): number {
  let depth = 0;
  let cursor = value;
  while (Array.isArray(cursor)) {
    depth += 1;
    cursor = cursor[0];
  }
  return depth;
}

function odinGeometry(area: OdinArea): GeoGeometry | null {
  const feature = area.feature;
  if (!feature?.coordinates) return null;
  const depth = coordinateDepth(feature.coordinates);
  const type = feature.type ?? (depth >= 4 ? "MultiPolygon" : depth === 3 ? "Polygon" : "Point");
  return normalizeGeometry({ type, coordinates: feature.coordinates });
}

export async function fetchOdin(): Promise<void> {
  const meta = LIVE_SOURCES.odin;
  const areas = await fetchJson<OdinArea[]>(ODIN_URL, 45_000);
  const features: GeoFeature[] = [];
  for (const area of areas) {
    const geometry = odinGeometry(area);
    const rows = area.outages?.length ? area.outages : [];
    for (const row of rows) {
      const customers = positiveOrNull(row.metersOut);
      if (customers == null) continue;
      const served = positiveOrNull(row.metersServed);
      const pct = served != null ? customers / served : null;
      const utilityId = row.utilityId != null ? String(row.utilityId) : "unknown";
      const county = row.county || area.id || "unknown";
      const id = `odin:${(row.outageKind || area.outageType || "area").toLowerCase()}:${county}:${utilityId}`;
      features.push({
        type: "Feature",
        id,
        geometry,
        properties: outageProps({
          id,
          source: "odin",
          severity: outageSeverity(pct, customers),
          customers_out: customers,
          customers_served: served,
          pct_out: pct,
          region_kind: (row.outageKind || "county").toLowerCase(),
          region_id: county,
          region_name: [area.countyName, row.stateName || area.stateName].filter(Boolean).join(", "),
          state: row.stateName || area.stateName || null,
          utility_id: utilityId,
          utility_name: row.utilityName || null,
          precision: String(row.outageKind || area.outageType || "county").toLowerCase() === "county" ? "county" : "incident_point",
          started_at: null,
          updated_at: isoNow(),
          source_url: ODIN_URL,
        }),
      });
    }
  }
  const payload: FeatureCollection = { type: "FeatureCollection", features: features.filter((f) => f.geometry) };
  writeEnvelope(envelopeFrom(meta, { fetched_at: isoNow(), ok: true, error: null, payload, coverage_note: OUTAGE_COVERAGE_NOTE }));
  console.log(`[live] odin ${payload.features.length} outage areas`);
}

const XCEL_FIELDS = "ticket,customers,cause,county,city,states,etr,off_,crewstatus,outagetype,outagestatus,xcelarea";

export async function fetchXcel(): Promise<void> {
  const meta = LIVE_SOURCES.xcel;
  const rows = await queryArcGis(XCEL_LAYER, XCEL_FIELDS);
  const features: GeoFeature[] = rows.map((row) => {
    const p = row.properties;
    const customers = positiveOrNull(p.customers);
    const ticket = p.ticket != null ? String(p.ticket) : String(p.objectid ?? "");
    const id = `xcel:${ticket}`;
    return {
      type: "Feature",
      id,
      geometry: row.geometry,
      properties: outageProps({
        id,
        source: "xcel_arcgis",
        severity: outageSeverity(null, customers),
        customers_out: customers,
        customers_served: null,
        pct_out: null,
        region_kind: "incident",
        region_name: [p.city, p.county, p.states].filter(Boolean).join(", "),
        state: p.states ?? null,
        county: p.county ?? null,
        city: p.city ?? null,
        utility_id: "15466",
        utility_name: "Public Service Company of Colorado (Xcel Energy)",
        precision: "incident_point",
        cause: p.cause ?? null,
        crew_status: p.crewstatus ?? null,
        etr: parseTime(p.etr),
        started_at: parseTime(p.off_),
        updated_at: isoNow(),
        outage_type: p.outagetype ?? null,
        source_url: XCEL_LAYER,
      }),
    };
  });
  writeEnvelope(envelopeFrom(meta, {
    fetched_at: isoNow(),
    ok: true,
    error: null,
    payload: { type: "FeatureCollection", features },
    coverage_note: OUTAGE_COVERAGE_NOTE,
  }));
  console.log(`[live] xcel ${features.length} incidents`);
}

export async function fetchPge(): Promise<void> {
  const meta = LIVE_SOURCES.pge;
  const seen = new Set<string>();
  const features: GeoFeature[] = [];
  let layerErrors = 0;
  for (const layer of PGE_LAYERS) {
    let rows: GeoFeature[] = [];
    try {
      rows = await queryArcGis(layer, "*");
    } catch (error) {
      layerErrors += 1;
      console.warn(`[live] pge layer failed: ${error instanceof Error ? error.message : error}`);
      continue;
    }
    for (const row of rows) {
      const p = row.properties;
      const nativeId = String(p.F_OUTAGE_ID ?? p.OUTAGE_ID ?? p.OBJECTID ?? "");
      if (!nativeId || seen.has(nativeId)) continue;
      seen.add(nativeId);
      const customers = positiveOrNull(p.EST_CUSTOMERS);
      const id = `pge:${nativeId}`;
      features.push({
        type: "Feature",
        id,
        geometry: row.geometry,
        properties: outageProps({
          id,
          source: "pge_arcgis",
          severity: outageSeverity(null, customers),
          customers_out: customers,
          customers_served: null,
          pct_out: null,
          region_kind: "incident",
          region_name: [p.CITY, p.COUNTY].filter(Boolean).join(", ") || "PG&E service area",
          state: "CA",
          county: p.COUNTY ?? null,
          city: p.CITY ?? null,
          utility_id: "14328",
          utility_name: "Pacific Gas and Electric",
          precision: "incident_point",
          cause: p.OUTAGE_CAUSE ?? null,
          crew_status: p.CREW_CURRENT_STATUS ?? null,
          etr: parseTime(p.CURRENT_ETOR),
          started_at: parseTime(p.OUTAGE_START),
          updated_at: parseTime(p.LAST_UPDATE) ?? isoNow(),
          source_url: layer,
        }),
      });
    }
  }
  if (layerErrors === PGE_LAYERS.length) throw new Error("PG&E outage layers failed");
  writeEnvelope(envelopeFrom(meta, {
    fetched_at: isoNow(),
    ok: true,
    error: null,
    payload: { type: "FeatureCollection", features },
    coverage_note: OUTAGE_COVERAGE_NOTE,
  }));
  console.log(`[live] pge ${features.length} incidents`);
}

/** Prefer a utility's own feed over ODIN for that utility id, when the utility fetch succeeded. */
export function publishOutages(): void {
  const odin = readEnvelope("odin");
  const xcel = readEnvelope("xcel");
  const pge = readEnvelope("pge");
  const suppress = new Set<string>();
  if (xcel?.fetched_at) for (const id of UTILITY_FEED_EIA_IDS.xcel) suppress.add(id);
  if (pge?.fetched_at) for (const id of UTILITY_FEED_EIA_IDS.pge) suppress.add(id);

  const features: GeoFeature[] = [];
  const push = (collection: FeatureCollection | undefined, sourceId: string) => {
    for (const feature of collection?.features ?? []) {
      if (sourceId === "odin" && suppress.has(String(feature.properties.utility_id ?? ""))) continue;
      features.push(feature);
    }
  };
  push(odin?.payload, "odin");
  push(xcel?.payload, "xcel");
  push(pge?.payload, "pge");

  const anyOk = Boolean(odin?.fetched_at || xcel?.fetched_at || pge?.fetched_at);
  const newest = [odin, xcel, pge]
    .map((item) => item?.fetched_at)
    .filter((value): value is string => Boolean(value))
    .sort()
    .pop() ?? null;

  writeEnvelope({
    ...envelopeFrom(LIVE_SOURCES.odin, {
      id: "outages",
      label: "Power outages",
      fetched_at: newest,
      ok: anyOk,
      error: anyOk ? null : "no data",
      payload: features.length ? { type: "FeatureCollection", features } : emptyCollection(),
      coverage_note: OUTAGE_COVERAGE_NOTE,
    }),
    attribution: [LIVE_SOURCES.odin, LIVE_SOURCES.xcel, LIVE_SOURCES.pge].map((s) => s.attribution).join(" "),
    license: [LIVE_SOURCES.odin, LIVE_SOURCES.xcel, LIVE_SOURCES.pge].map((s) => `${s.label}: ${s.license}`).join(" "),
    cadence_note: "ODIN, Xcel, and PG&E are each polled about every 5 minutes. Blank areas have no feed and are no data, not zero.",
  });
}
