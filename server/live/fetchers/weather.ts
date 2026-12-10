import fs from "fs";
import path from "path";
import { LIVE_SOURCES, USDM_CREDIT } from "../../../src/lib/liveCatalog.ts";
import { queryArcGis } from "../arcgis.ts";
import { envelopeFrom, writeEnvelope, LIVE_DIR, type FeatureCollection, type GeoFeature, type GeoGeometry } from "../cache.ts";
import { fetchJson } from "../http.ts";
import { bboxOf, isoNow, normalizeGeometry, positiveOrNull, simplifyGeometry } from "../geometry.ts";

const NWS_ALERTS = "https://api.weather.gov/alerts/active?status=actual";
const NIFC_LAYER =
  "https://services3.arcgis.com/T4QMspbfLg3qTGWY/arcgis/rest/services/WFIGS_Interagency_Perimeters_Current/FeatureServer/0";
const USDM_URL = "https://mesonet.agron.iastate.edu/geojson/usdm.py";
const ZONE_DIR = path.join(LIVE_DIR, "nws-zones");

const GRID_EVENT =
  /winter|blizzard|ice storm|extreme cold|wind chill|hard freeze|freeze warning|excessive heat|extreme heat|heat advisory|red flag|fire weather|high wind|extreme wind|hurricane|tropical storm|typhoon|storm surge|\bflood\b/i;

const HEAT_OR_COLD =
  /winter|blizzard|ice storm|extreme cold|wind chill|hard freeze|freeze warning|excessive heat|extreme heat|heat advisory/i;

const NIFC_FIELDS = [
  "poly_IncidentName",
  "poly_GISAcres",
  "poly_Acres_AutoCalc",
  "poly_DateCurrent",
  "attr_IncidentName",
  "attr_POOState",
  "attr_IncidentTypeCategory",
  "attr_PercentContained",
  "attr_FireCause",
  "attr_POOCounty",
].join(",");

const DM_LABEL = ["Abnormally Dry", "Moderate Drought", "Severe Drought", "Extreme Drought", "Exceptional Drought"];

function nwsSeverity(value: unknown): string {
  const text = String(value || "").toLowerCase();
  if (text === "extreme") return "emergency";
  if (text === "severe") return "severe";
  if (text === "moderate") return "moderate";
  if (text === "minor") return "minor";
  return "minor";
}

interface NwsFeature {
  id?: string;
  geometry?: unknown;
  properties?: Record<string, unknown>;
}

function zoneCachePath(type: string, id: string): string {
  return path.join(ZONE_DIR, `${type}-${id}.json`);
}

async function zoneGeometry(zoneUrl: string): Promise<GeoGeometry | null> {
  const match = zoneUrl.match(/\/zones\/([a-z]+)\/([A-Z0-9]+)/i);
  if (!match) return null;
  const type = match[1].toLowerCase();
  const id = match[2].toUpperCase();
  const file = zoneCachePath(type, id);
  try {
    const cached = JSON.parse(fs.readFileSync(file, "utf8")) as { geometry?: unknown };
    return normalizeGeometry(cached.geometry);
  } catch {
    /* fetch below */
  }
  const feature = await fetchJson<{ geometry?: unknown }>(`https://api.weather.gov/zones/${type}/${id}`, 20_000);
  const geometry = simplifyGeometry(normalizeGeometry(feature.geometry), 0.02);
  if (!geometry) return null;
  fs.mkdirSync(ZONE_DIR, { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ geometry }));
  return geometry;
}

async function pool<T>(items: T[], limit: number, task: (item: T) => Promise<void>): Promise<void> {
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const item = items[cursor++];
      await task(item);
    }
  });
  await Promise.all(workers);
}

function combinePolygons(geometries: GeoGeometry[]): GeoGeometry | null {
  const parts: number[][][][] = [];
  for (const geometry of geometries) {
    if (geometry.type === "Polygon") parts.push(geometry.coordinates);
    else if (geometry.type === "MultiPolygon") parts.push(...geometry.coordinates);
  }
  if (!parts.length) return null;
  if (parts.length === 1) return { type: "Polygon", coordinates: parts[0] };
  return { type: "MultiPolygon", coordinates: parts };
}

export async function fetchNws(): Promise<void> {
  const meta = LIVE_SOURCES.nws;
  const body = await fetchJson<{ features?: NwsFeature[] }>(NWS_ALERTS, 45_000);
  const relevant = (body.features ?? []).filter((feature) => GRID_EVENT.test(String(feature.properties?.event ?? "")));
  const zoneUrls = new Set<string>();
  for (const feature of relevant) {
    if (feature.geometry) continue;
    const zones = feature.properties?.affectedZones;
    if (Array.isArray(zones)) for (const zone of zones) if (typeof zone === "string") zoneUrls.add(zone);
  }
  const zoneMap = new Map<string, GeoGeometry | null>();
  let zoneFailures = 0;
  await pool([...zoneUrls], 3, async (url) => {
    try {
      zoneMap.set(url, await zoneGeometry(url));
    } catch (error) {
      zoneFailures += 1;
      zoneMap.set(url, null);
      if (zoneFailures <= 3) console.warn(`[live] nws zone failed: ${error instanceof Error ? error.message : error}`);
    }
  });

  const features: GeoFeature[] = [];
  let unmapped = 0;
  for (const feature of relevant) {
    const props = feature.properties ?? {};
    const zones = Array.isArray(props.affectedZones) ? props.affectedZones.filter((z): z is string => typeof z === "string") : [];
    let geometry = simplifyGeometry(normalizeGeometry(feature.geometry), 0.02);
    if (!geometry) {
      const joined = zones.map((zone) => zoneMap.get(zone)).filter((g): g is GeoGeometry => Boolean(g));
      geometry = simplifyGeometry(combinePolygons(joined), 0.03);
    }
    if (!geometry) {
      unmapped += 1;
      continue;
    }
    const event = String(props.event ?? "Weather alert");
    const id = `nws:${String(props.id ?? feature.id ?? event)}`;
    const ugc = (props.geocode as { UGC?: string[] } | undefined)?.UGC ?? [];
    features.push({
      type: "Feature",
      id,
      geometry,
      properties: {
        id,
        source: "nws",
        type: "alert",
        severity: nwsSeverity(props.severity),
        nws_severity: props.severity ?? null,
        event,
        headline: props.headline ?? event,
        region_kind: "nws_zone",
        region_name: String(props.areaDesc ?? event).slice(0, 240),
        region_id: ugc.slice(0, 8).join(","),
        customers_out: null,
        customers_known: 0,
        precision: "nws_zone",
        heat_or_cold: HEAT_OR_COLD.test(event) ? 1 : 0,
        started_at: props.onset ?? props.effective ?? null,
        updated_at: props.sent ?? isoNow(),
        expires_at: props.expires ?? props.ends ?? null,
        sender: props.senderName ?? null,
        instruction: typeof props.instruction === "string" ? props.instruction.slice(0, 400) : null,
        source_url: NWS_ALERTS,
        status: "fresh",
        bbox: bboxOf(geometry),
      },
    });
  }

  const payload: FeatureCollection = {
    type: "FeatureCollection",
    features,
    unmapped_count: unmapped,
    coverage_note: unmapped
      ? `${unmapped} grid-relevant alerts had no zone shape and are not drawn. That is no data, not the absence of weather.`
      : "Alerts outside the grid-and-water filter are omitted. Areas with no alert polygon are not a claim that nothing is happening.",
  };
  writeEnvelope(envelopeFrom(meta, { fetched_at: isoNow(), ok: true, error: null, payload, coverage_note: String(payload.coverage_note) }));
  console.log(`[live] nws ${features.length} alerts (${unmapped} without geometry, ${zoneUrls.size} zones)`);
}

export async function fetchNifc(): Promise<void> {
  const meta = LIVE_SOURCES.nifc;
  const rows = await queryArcGis(NIFC_LAYER, NIFC_FIELDS, 60_000);
  const features: GeoFeature[] = rows.flatMap((row, index) => {
    const p = row.properties;
    const name = String(p.poly_IncidentName || p.attr_IncidentName || `Fire ${index + 1}`);
    const acres = positiveOrNull(p.poly_GISAcres) ?? positiveOrNull(p.poly_Acres_AutoCalc);
    const id = `nifc:${name}:${p.attr_POOState ?? index}`;
    const geometry = simplifyGeometry(row.geometry, 0.01);
    if (!geometry) return [];
    const feature: GeoFeature = {
      type: "Feature",
      id,
      geometry,
      properties: {
        id,
        source: "nifc",
        type: "wildfire",
        severity: "severe",
        incident_name: name,
        acres,
        acres_known: acres == null ? 0 : 1,
        contained_pct: p.attr_PercentContained ?? null,
        cause: p.attr_FireCause ?? null,
        incident_type: p.attr_IncidentTypeCategory ?? null,
        region_kind: "incident",
        region_name: [name, p.attr_POOCounty, p.attr_POOState].filter(Boolean).join(", "),
        state: p.attr_POOState ?? null,
        customers_out: null,
        customers_known: 0,
        precision: "incident_point",
        updated_at: p.poly_DateCurrent ?? isoNow(),
        source_url: NIFC_LAYER,
        status: "fresh",
      },
    };
    return [feature];
  });

  writeEnvelope(envelopeFrom(meta, {
    fetched_at: isoNow(),
    ok: true,
    error: null,
    payload: { type: "FeatureCollection", features },
    coverage_note: "Perimeters are the current NIFC set. No polygon means this feed has no perimeter there, not that a fire count is zero.",
  }));
  console.log(`[live] nifc ${features.length} perimeters`);
}

const PSPS_LAYERS: Array<{ utility: string; status: string; url: string; source: string }> = [
  { utility: "PG&E", status: "PSPS location", source: "psps_pge", url: "https://ags.pge.esriemcs.com/arcgis/rest/services/43/outages/MapServer/2" },
  { utility: "PG&E", status: "PSPS polygon", source: "psps_pge", url: "https://ags.pge.esriemcs.com/arcgis/rest/services/43/outages/MapServer/7" },
  { utility: "SCE", status: "under consideration", source: "psps_sce", url: "https://sce-outage-ags.esriemcs.com/arcgis/rest/services/43/psps/MapServer/0" },
  { utility: "SCE", status: "active", source: "psps_sce", url: "https://sce-outage-ags.esriemcs.com/arcgis/rest/services/43/psps/MapServer/1" },
  { utility: "Xcel Energy", status: "PSPS point", source: "psps_xcel", url: "https://emcs-gis.esriemcs.com/arcgis/rest/services/Xcel/XcelOutage/MapServer/2" },
  { utility: "Xcel Energy", status: "PSPS area", source: "psps_xcel", url: "https://emcs-gis.esriemcs.com/arcgis/rest/services/Xcel/XcelOutage/MapServer/4" },
];

export async function fetchPsps(): Promise<void> {
  const meta = LIVE_SOURCES.psps;
  const features: GeoFeature[] = [];
  const layerNotes: string[] = [];
  let layerErrors = 0;
  for (const layer of PSPS_LAYERS) {
    let rows: Awaited<ReturnType<typeof queryArcGis>> = [];
    try {
      rows = await queryArcGis(layer.url, "*", 40_000);
      layerNotes.push(`${layer.utility} ${layer.status}: ${rows.length}`);
    } catch (error) {
      layerErrors += 1;
      const message = error instanceof Error ? error.message : String(error);
      layerNotes.push(`${layer.utility} ${layer.status}: no data (${message.slice(0, 120)})`);
      console.warn(`[live] psps ${layer.utility} ${layer.status} failed: ${message}`);
      continue;
    }
    rows.forEach((row, index) => {
      const p = row.properties;
      const customers = positiveOrNull(p.GrandTotal) ?? positiveOrNull(p.EST_CUSTOMERS) ?? positiveOrNull(p.customers);
      const name = String(p.CIRCUIT_NAME || p.OUTAGE_ID || p.city || `${layer.utility} ${index + 1}`);
      const id = `${layer.source}:${name}:${p.COUNTY_FIPS ?? p.county ?? index}`;
      features.push({
        type: "Feature",
        id,
        geometry: simplifyGeometry(row.geometry, 0.01),
        properties: {
          id,
          source: layer.source,
          type: "psps",
          severity: layer.status === "active" || layer.status === "PSPS polygon" ? "severe" : "moderate",
          psps_status: layer.status,
          utility_name: layer.utility,
          circuit: p.CIRCUIT_NAME ?? null,
          customers_out: customers,
          customers_known: customers == null ? 0 : 1,
          region_kind: "circuit",
          region_name: [name, p.COUNTY || p.county || p.city, layer.utility].filter(Boolean).join(", "),
          state: p.states ?? (layer.utility === "Xcel Energy" ? "CO" : "CA"),
          precision: row.geometry?.type === "Point" ? "incident_point" : "circuit",
          started_at: p.StartDate ?? p.off_ ?? null,
          etr: p.ERT ?? p.etr ?? null,
          updated_at: isoNow(),
          source_url: layer.url,
          status: "fresh",
        },
      });
    });
  }
  const drawn = features.filter((feature) => feature.geometry);
  if (layerErrors === PSPS_LAYERS.length) {
    throw new Error(layerNotes.join("; "));
  }
  writeEnvelope(envelopeFrom(meta, {
    fetched_at: isoNow(),
    ok: true,
    error: null,
    payload: {
      type: "FeatureCollection",
      features: drawn,
      layer_counts: layerNotes.join("; "),
      coverage_note: drawn.length
        ? "PSPS polygons are active or under consideration at the utility. Other utilities are no data, not zero."
        : "These PG&E, SCE, and Xcel layers responded with no active PSPS features. That is an empty feed, not a national zero. Other utilities are no data.",
    },
    coverage_note: drawn.length
      ? "Other utilities have no PSPS feed here and are no data, not zero."
      : "PG&E, SCE, and Xcel returned no active PSPS features. Other utilities are no data, not zero.",
  }));
  console.log(`[live] psps ${drawn.length} features (${layerNotes.join("; ")})`);
}

export async function fetchUsdm(): Promise<void> {
  const meta = LIVE_SOURCES.usdm;
  const body = await fetchJson<{ features?: Array<{ properties?: { date?: string; dm?: number }; geometry?: unknown }> }>(USDM_URL, 60_000);
  const features: GeoFeature[] = (body.features ?? []).flatMap((feature) => {
    const dm = Number(feature.properties?.dm);
    const label = DM_LABEL[dm] ?? `D${feature.properties?.dm}`;
    const date = feature.properties?.date ?? null;
    const id = `usdm:${date}:D${dm}`;
    const geometry = simplifyGeometry(normalizeGeometry(feature.geometry), 0.04);
    if (!geometry || !Number.isFinite(dm)) return [];
    const item: GeoFeature = {
      type: "Feature",
      id,
      geometry,
      properties: {
        id,
        source: "usdm",
        type: "drought",
        severity: dm >= 3 ? "severe" : dm >= 1 ? "moderate" : "minor",
        dm: Number.isFinite(dm) ? dm : null,
        dm_label: label,
        map_date: date,
        region_kind: "national",
        region_name: `U.S. Drought Monitor ${label}`,
        customers_out: null,
        customers_known: 0,
        precision: "county",
        updated_at: date ? `${date}T00:00:00Z` : isoNow(),
        source_url: "https://droughtmonitor.unl.edu",
        attribution: USDM_CREDIT,
        status: "fresh",
      },
    };
    return [item];
  });

  writeEnvelope(envelopeFrom(meta, {
    fetched_at: isoNow(),
    ok: true,
    error: null,
    attribution: USDM_CREDIT,
    payload: {
      type: "FeatureCollection",
      features,
      coverage_note: "Classes are D0–D4. Land in none of these polygons is USDM None for this week, which is a published class, not a missing feed. A failed fetch is no data.",
    },
    coverage_note: "D0–D4 only. Areas outside these polygons are USDM None for this map week, not a missing feed.",
  }));
  console.log(`[live] usdm ${features.length} drought classes`);
}
