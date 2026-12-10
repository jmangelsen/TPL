import fs from "fs";
import path from "path";
import { LIVE_SOURCES } from "../../../src/lib/liveCatalog.ts";
import {
  RANKING_EXCLUDED_BA,
  TPL_THRESHOLD_NOTE,
  classifyStress,
  servedLoadDrop,
  type IsoNotice,
} from "../../../src/lib/gridStress.ts";
import { HIFLD_ID_TO_BA } from "../baCrosswalk.ts";
import { queryArcGis } from "../arcgis.ts";
import {
  LIVE_DIR,
  envelopeFrom,
  readEnvelope,
  writeEnvelope,
  type FeatureCollection,
  type GeoFeature,
  type GeoGeometry,
} from "../cache.ts";
import { fetchJson, fetchText, parseJson } from "../http.ts";
import { bboxOf, bboxesOverlap, isoNow, numOrNull, positiveOrNull, simplifyGeometry } from "../geometry.ts";

const BA_LAYER = "https://services5.arcgis.com/HDRa0B57OVrv2E1q/arcgis/rest/services/Control_Areas/FeatureServer/0";
const ERCOT_URL = "https://www.ercot.com/api/1/services/read/dashboards/daily-prc.json";
const CAISO_URL = "https://www.caiso.com/outlook/current/stats.txt";
const EIA_URL = "https://api.eia.gov/v2/electricity/rto/region-data/data/";

let eiaSkipLogged = false;

export async function fetchBaAreas(): Promise<void> {
  const meta = LIVE_SOURCES.ba_areas;
  const rows = await queryArcGis(BA_LAYER, "ID,NAME,STATE,YEAR", 90_000);
  const features: GeoFeature[] = [];
  for (const row of rows) {
    const geometry = simplifyGeometry(row.geometry, 0.08);
    if (!geometry) continue;
    const hifldId = String(row.properties.ID ?? "");
    const code = HIFLD_ID_TO_BA[hifldId] ?? null;
    const id = `ba:${code ?? hifldId}`;
    features.push({
      type: "Feature",
      id,
      geometry,
      properties: {
        id,
        hifld_id: hifldId,
        ba_code: code,
        ba_name: row.properties.NAME ?? null,
        state: row.properties.STATE ?? null,
        hifld_year: row.properties.YEAR ?? null,
        bbox: bboxOf(geometry),
        source_url: BA_LAYER,
      },
    });
  }
  writeEnvelope(envelopeFrom(meta, {
    fetched_at: isoNow(),
    ok: true,
    error: null,
    payload: { type: "FeatureCollection", features },
  }));
  console.log(`[live] ba areas ${features.length}`);
}

interface ErcotBody {
  lastUpdated?: string;
  current_condition?: {
    condition_note?: string;
    eea_level?: number;
    state?: string;
    title?: string;
    prc_value?: string;
  };
}

export async function fetchErcot(): Promise<void> {
  const meta = LIVE_SOURCES.ercot;
  const body = await fetchJson<ErcotBody>(ERCOT_URL, 30_000);
  const condition = body.current_condition ?? {};
  const eea = Number(condition.eea_level);
  const title = `${condition.title ?? ""} ${condition.state ?? ""}`.toLowerCase();
  let notice: IsoNotice = "unknown";
  if (Number.isFinite(eea) && eea >= 1) notice = "emergency";
  else if (/watch|advisory|conservation|emergency/.test(title) && condition.state !== "normal") notice = "advisory";
  else if (condition.state === "normal" || eea === 0) notice = "none";
  const payload: FeatureCollection = {
    type: "FeatureCollection",
    features: [],
    notice,
    eea_level: Number.isFinite(eea) ? eea : null,
    title: condition.title ?? null,
    note: condition.condition_note ?? null,
    prc_mw: positiveOrNull(String(condition.prc_value ?? "").replace(/,/g, "")),
    updated_at: body.lastUpdated ?? isoNow(),
  };
  writeEnvelope(envelopeFrom(meta, { fetched_at: isoNow(), ok: true, error: null, payload }));
  console.log(`[live] ercot notice ${notice} eea ${condition.eea_level}`);
}

export async function fetchCaiso(): Promise<void> {
  const meta = LIVE_SOURCES.caiso;
  const text = await fetchText(CAISO_URL, 30_000);
  const body = parseJson<Record<string, unknown>>(text, CAISO_URL);
  const statusList = Array.isArray(body.gridstatus) ? body.gridstatus.map((item) => String(item)) : [];
  const joined = statusList.join(" ").toLowerCase();
  let notice: IsoNotice = "unknown";
  if (/emergency|eea|stage [123]|load shed|load curtail/.test(joined)) notice = "emergency";
  else if (/warning|watch|advisory|flex|restricted maintenance|conservation/.test(joined)) notice = "advisory";
  else if (joined.includes("normal")) notice = "none";
  else if (statusList.length) notice = "none";
  const payload: FeatureCollection = {
    type: "FeatureCollection",
    features: [],
    notice,
    gridstatus: statusList,
    demand_mw: positiveOrNull(body.CurrentSystemDemand),
    forecast_peak_mw: positiveOrNull(body.todayForecastPeakDemand),
    reserve_mw: positiveOrNull(body.Current_reserve),
    updated_at: body.slotDate != null ? String(body.slotDate) : isoNow(),
  };
  writeEnvelope(envelopeFrom(meta, { fetched_at: isoNow(), ok: true, error: null, payload }));
  console.log(`[live] caiso notice ${notice} status ${statusList.join(", ") || "none"}`);
}

interface EiaRow {
  period?: string;
  respondent?: string;
  "respondent-name"?: string;
  type?: string;
  "type-name"?: string;
  value?: number | string;
}

function isForecast(row: EiaRow): boolean {
  const type = String(row.type ?? "");
  const name = String(row["type-name"] ?? "");
  return type === "DF" || /forecast/i.test(name);
}

function isDemand(row: EiaRow): boolean {
  if (isForecast(row)) return false;
  const type = String(row.type ?? "");
  const name = String(row["type-name"] ?? "");
  return type === "D" || /^demand$/i.test(name) || name === "Demand";
}

export async function fetchEia(): Promise<void> {
  const meta = LIVE_SOURCES.eia930;
  const key = process.env.EIA_API_KEY?.trim();
  if (!key) {
    if (!eiaSkipLogged) {
      console.log("[live] EIA-930 skipped: EIA_API_KEY is not set");
      eiaSkipLogged = true;
    }
    writeEnvelope(envelopeFrom(meta, {
      fetched_at: null,
      ok: false,
      skipped: true,
      error: "EIA_API_KEY is not set",
      payload: { type: "FeatureCollection", features: [], skipped: true },
    }));
    return;
  }

  const rows: EiaRow[] = [];
  const pageSize = 5000;
  for (let page = 0; page < 8; page++) {
    const params = new URLSearchParams();
    params.set("api_key", key);
    params.set("frequency", "hourly");
    params.set("data[0]", "value");
    params.set("sort[0][column]", "period");
    params.set("sort[0][direction]", "desc");
    params.set("length", String(pageSize));
    params.set("offset", String(page * pageSize));
    const url = `${EIA_URL}?${params.toString()}`;
    let body: { response?: { data?: EiaRow[] }; error?: { message?: string } };
    try {
      body = await fetchJson(url, 45_000);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(message.replace(/api_key=[^&\s]+/gi, "api_key=REDACTED"));
    }
    if (body.error) throw new Error(body.error.message || "EIA API error");
    const batch = body.response?.data ?? [];
    rows.push(...batch);
    if (batch.length < pageSize) break;
  }
  if (!rows.length) throw new Error("EIA-930 returned no rows");

  const payload: FeatureCollection = {
    type: "FeatureCollection",
    features: [],
    rows: rows.map((row) => ({
      period: row.period ?? null,
      ba: row.respondent ?? null,
      name: row["respondent-name"] ?? null,
      type: row.type ?? null,
      type_name: row["type-name"] ?? null,
      value: numOrNull(row.value),
    })),
  };
  writeEnvelope(envelopeFrom(meta, { fetched_at: isoNow(), ok: true, error: null, skipped: false, payload }));
  console.log(`[live] eia930 ${rows.length} hourly rows`);
}

interface SeriesPoint {
  period: string;
  value: number;
}

function hourOf(period: string): number | null {
  const match = period.match(/T(\d{2})/);
  return match ? Number(match[1]) : null;
}

function summarizeBa(points: SeriesPoint[], forecasts: SeriesPoint[]): {
  demand: number | null;
  forecast: number | null;
  period: string | null;
  peak: number | null;
  median: number | null;
} {
  const demandPoints = points.filter((point) => point.value > 0).sort((a, b) => (a.period < b.period ? 1 : -1));
  const latest = demandPoints[0];
  if (!latest) return { demand: null, forecast: null, period: null, peak: null, median: null };
  const history = demandPoints.slice(1);
  const periods = history.map((point) => Date.parse(point.period.length === 13 ? `${point.period}:00Z` : point.period)).filter(Number.isFinite);
  const spanDays = periods.length ? (Math.max(...periods) - Math.min(...periods)) / 86400000 : 0;
  const peak = spanDays >= 300 ? Math.max(...history.map((point) => point.value)) : null;
  const hour = hourOf(latest.period);
  const sameHour = hour == null ? [] : history.filter((point) => hourOf(point.period) === hour).slice(0, 14);
  let median: number | null = null;
  if (sameHour.length >= 8) {
    const sorted = sameHour.map((point) => point.value).sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    median = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  }
  const forecast = forecasts.find((point) => point.period === latest.period)?.value ?? forecasts[0]?.value ?? null;
  return {
    demand: latest.value,
    forecast: forecast != null && forecast > 0 ? forecast : null,
    period: latest.period,
    peak,
    median,
  };
}

function isoForBa(code: string | null, ercot: FeatureCollection | undefined, caiso: FeatureCollection | undefined): { notice: IsoNotice; detail: string } {
  if (code === "ERCO") {
    const notice = (ercot?.notice as IsoNotice) || "unknown";
    const title = ercot?.title ? String(ercot.title) : "ERCOT status unavailable";
    const eea = ercot?.eea_level;
    return { notice: ercot ? notice : "unknown", detail: eea == null ? title : `${title} (EEA ${eea})` };
  }
  if (code === "CISO") {
    const notice = (caiso?.notice as IsoNotice) || "unknown";
    const status = Array.isArray(caiso?.gridstatus) ? (caiso?.gridstatus as string[]).join(", ") : "CAISO status unavailable";
    return { notice: caiso ? notice : "unknown", detail: status || "CAISO status unavailable" };
  }
  return { notice: "none", detail: "No ISO emergency feed is polled for this balancing authority." };
}

function heatOverlap(bbox: [number, number, number, number] | null, alerts: GeoFeature[]): boolean | null {
  if (!alerts) return null;
  if (!bbox) return null;
  for (const alert of alerts) {
    if (Number(alert.properties.heat_or_cold) !== 1) continue;
    const other = alert.properties.bbox as [number, number, number, number] | undefined;
    if (other && bboxesOverlap(bbox, other)) return true;
  }
  return false;
}

export function publishStress(): void {
  const areas = readEnvelope("ba_areas");
  const eia = readEnvelope("eia930");
  const ercot = readEnvelope("ercot");
  const caiso = readEnvelope("caiso");
  const nws = readEnvelope("nws");
  const alertsOk = Boolean(nws?.fetched_at);
  const alertFeatures = alertsOk ? nws?.payload.features ?? [] : null;

  const byBa = new Map<string, { demand: SeriesPoint[]; forecast: SeriesPoint[] }>();
  const eiaRows = (eia?.ok ? (eia.payload.rows as Array<Record<string, unknown>> | undefined) : undefined) ?? [];
  for (const row of eiaRows) {
    const code = String(row.ba ?? "");
    const period = String(row.period ?? "");
    const value = numOrNull(row.value);
    if (!code || !period || value == null || value <= 0) continue;
    const bucket = byBa.get(code) ?? { demand: [], forecast: [] };
    const typeName = String(row.type_name ?? "");
    const type = String(row.type ?? "");
    const forecast = type === "DF" || /forecast/i.test(typeName);
    const demand = !forecast && (type === "D" || /demand/i.test(typeName));
    if (forecast) bucket.forecast.push({ period, value });
    else if (demand) bucket.demand.push({ period, value });
    byBa.set(code, bucket);
  }

  const features: GeoFeature[] = (areas?.payload.features ?? []).map((area) => {
    const code = area.properties.ba_code ? String(area.properties.ba_code) : null;
    const series = code ? byBa.get(code) : undefined;
    const summary = summarizeBa(series?.demand ?? [], series?.forecast ?? []);
    let demand = summary.demand;
    let forecast = summary.forecast;
    let demandSource: string | null = demand != null ? "EIA-930" : null;
    if (demand == null && code === "CISO") {
      const caisoDemand = positiveOrNull(caiso?.payload.demand_mw);
      if (caisoDemand != null) {
        demand = caisoDemand;
        demandSource = "CAISO Today's Outlook";
        forecast = positiveOrNull(caiso?.payload.forecast_peak_mw);
      }
    }
    const iso = isoForBa(code, ercot?.fetched_at ? ercot.payload : undefined, caiso?.fetched_at ? caiso.payload : undefined);
    const classified = classifyStress({
      demandMw: demand,
      priorYearPeakMw: summary.peak,
      iso: iso.notice,
    });
    const bbox = (area.properties.bbox as [number, number, number, number] | undefined) ?? bboxOf(area.geometry as GeoGeometry);
    const heat = alertFeatures == null ? null : heatOverlap(bbox, alertFeatures);
    const drop = servedLoadDrop({
      demandMw: summary.demand,
      sameHourMedianMw: summary.median,
      heatOrColdAlert: heat,
    });
    const id = String(area.properties.id ?? area.id);
    return {
      type: "Feature" as const,
      id,
      geometry: area.geometry,
      properties: {
        ...area.properties,
        id,
        source: "tpl_stress",
        type: "stress",
        severity: classified.level,
        stress_level: classified.level,
        demand_mw: demand,
        demand_known: demand == null ? 0 : 1,
        demand_source: demandSource,
        forecast_mw: forecast,
        forecast_known: forecast == null ? 0 : 1,
        pct_of_peak: classified.pctOfPeak,
        pct_known: classified.pctOfPeak == null ? 0 : 1,
        prior_year_peak_mw: summary.peak,
        peak_known: summary.peak == null ? 0 : 1,
        peak_basis: summary.peak == null ? "no data" : "trailing 365-day peak",
        eia_period: summary.period,
        iso_notice: iso.notice,
        iso_detail: iso.detail,
        ercot_prc_mw: code === "ERCO" ? ercot?.payload.prc_mw ?? null : null,
        served_load_drop: drop,
        heat_or_cold_alert: heat,
        ranking_excluded: code != null && RANKING_EXCLUDED_BA.has(code) ? 1 : 0,
        threshold_note: TPL_THRESHOLD_NOTE,
        customers_out: null,
        customers_known: 0,
        precision: "ba",
        region_kind: "ba",
        region_id: code,
        region_name: area.properties.ba_name ?? code ?? "Balancing authority",
        updated_at: isoNow(),
        status: classified.level === "unknown" ? "no data" : "fresh",
      },
    };
  });

  const eiaNote = eia?.skipped
    ? "EIA-930 hourly demand was skipped because EIA_API_KEY is not set. Share of prior-year peak is no data, not zero."
    : eia?.ok
      ? "EIA-930 demand is loaded. A prior-year peak is published only when the fetched history covers at least 300 days; otherwise the peak is no data."
      : "EIA-930 demand is no data right now. Share of peak is no data, not zero.";

  writeEnvelope({
    ...envelopeFrom(LIVE_SOURCES.eia930, {
      id: "stress",
      label: "Balancing authority stress",
      fetched_at: isoNow(),
      ok: Boolean(areas?.fetched_at),
      skipped: false,
      error: areas?.fetched_at ? null : "Balancing authority shapes are no data",
      payload: {
        type: "FeatureCollection",
        features,
        thresholds: TPL_THRESHOLD_NOTE,
        eia_note: eiaNote,
        coverage_note: "Grey areas are no data: demand or the prior-year peak is missing, or the ISO notice could not be checked. Grey is not a normal grid and not zero stress.",
      },
      coverage_note: "Areas without a demand feed are no data, not zero stress.",
    }),
    attribution: `${LIVE_SOURCES.ba_areas.attribution} ${LIVE_SOURCES.eia930.attribution} ${LIVE_SOURCES.ercot.attribution} ${LIVE_SOURCES.caiso.attribution} Stress colors use TPL's own thresholds.`,
    license: "HIFLD boundaries are public. EIA-930 is public domain and is fetched only with EIA_API_KEY. ERCOT and CAISO terms apply to their status feeds. Thresholds are TPL's.",
    cadence_note: "Authority shapes refresh daily. ERCOT is polled about every 5 minutes, CAISO about every 10, and EIA-930 hourly when a key is set. This is not a real-time SCADA view.",
  });

  appendStressHistory(features);
}

let historyHour: string | null = null;

function appendStressHistory(features: GeoFeature[]): void {
  const hour = new Date().toISOString().slice(0, 13);
  if (historyHour === hour) return;
  const rows = features
    .filter((feature) => feature.properties.demand_known === 1 && feature.properties.demand_source === "EIA-930")
    .map((feature) => ({
      hour,
      ba: feature.properties.ba_code ?? null,
      demand_mw: feature.properties.demand_mw,
      pct_of_peak: feature.properties.pct_of_peak,
      level: feature.properties.stress_level,
      served_load_drop: feature.properties.served_load_drop,
    }));
  if (!rows.length) return;
  historyHour = hour;
  const dir = path.join(LIVE_DIR, "history");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `stress-${hour.slice(0, 10)}.jsonl`);
  fs.appendFileSync(file, rows.map((row) => JSON.stringify(row)).join("\n") + "\n");
}
