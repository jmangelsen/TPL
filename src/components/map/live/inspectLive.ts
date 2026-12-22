import type { Map as MlMap, MapGeoJSONFeature } from "maplibre-gl";
import type { InspectedFeature, InspectedKind } from "../InfoCard";
import { NO_DATA, USDM_CREDIT } from "../../../lib/liveCatalog";
import { TPL_THRESHOLD_NOTE } from "../../../lib/gridStress";

/** A draped live fill at a trace opacity is not a click target. The outline still is. */
function liveFillInspectable(map: MlMap, id: string): boolean {
  try {
    const opacity = map.getPaintProperty(id, "fill-opacity");
    if (typeof opacity === "number") return opacity >= 0.12;
  } catch {
    /* paint is optional */
  }
  return !map.getTerrain();
}

const CLICK_ORDER: Array<{ layers: string[]; kind: InspectedKind }> = [
  { layers: ["live-outage-points", "live-outages-fill"], kind: "outage" },
  { layers: ["live-psps-fill"], kind: "psps" },
  { layers: ["live-fires-fill"], kind: "wildfire" },
  { layers: ["live-alerts-fill"], kind: "alert" },
  { layers: ["live-stress-line", "live-stress-fill"], kind: "balancingAuthority" },
  { layers: ["live-drought-fill"], kind: "drought" },
];

function knownText(props: Record<string, unknown>, knownKey: string, valueKey: string, format: (n: number) => string): string {
  if (Number(props[knownKey]) !== 1) return NO_DATA;
  const n = Number(props[valueKey]);
  if (!Number.isFinite(n)) return NO_DATA;
  return format(n);
}

function text(value: unknown): string {
  if (value == null || String(value).trim() === "" || String(value) === "null") return NO_DATA;
  return String(value);
}

function dropText(value: unknown): string {
  if (value === true || value === "true" || value === 1) return "Yes";
  if (value === false || value === "false" || value === 0) return "No";
  return NO_DATA;
}

function levelColor(level: string): string {
  if (level === "emergency") return "#FF5A5A";
  if (level === "tight") return "#F5A524";
  if (level === "normal") return "#3DDC97";
  return "#9AA0AE";
}

export function tryInspectLive(
  map: MlMap,
  event: { point: { x: number; y: number }; lngLat: { lng: number; lat: number } },
): InspectedFeature | null {
  const pad = 5;
  const box: [[number, number], [number, number]] = [
    [event.point.x - pad, event.point.y - pad],
    [event.point.x + pad, event.point.y + pad],
  ];
  for (const group of CLICK_ORDER) {
    const layers = group.layers.filter((id) => {
      if (!map.getLayer(id) || map.getLayoutProperty(id, "visibility") === "none") return false;
      if (id.endsWith("-fill") && !liveFillInspectable(map, id)) return false;
      return true;
    });
    if (!layers.length) continue;
    const hits = map.queryRenderedFeatures(box, { layers });
    if (!hits.length) continue;
    return buildLiveCard(group.kind, hits[0], map, event.lngLat);
  }
  return null;
}

function buildLiveCard(
  kind: InspectedKind,
  feature: MapGeoJSONFeature,
  map: MlMap,
  lngLat: { lng: number; lat: number },
): InspectedFeature {
  const props = (feature.properties ?? {}) as Record<string, unknown>;
  const at: [number, number] = [lngLat.lng, lngLat.lat];
  const projected = map.project(at);
  const base = { lngLat: at, screenPoint: { x: projected.x, y: projected.y }, pinned: true, properties: props };
  if (kind === "outage") return outageCard(props, base);
  if (kind === "alert") return alertCard(props, base);
  if (kind === "wildfire") return fireCard(props, base);
  if (kind === "psps") return pspsCard(props, base);
  if (kind === "drought") return droughtCard(props, base);
  return stressCard(props, base, map, lngLat);
}

type CardBase = Pick<InspectedFeature, "lngLat" | "screenPoint" | "pinned" | "properties">;

function outageCard(props: Record<string, unknown>, base: CardBase): InspectedFeature {
  const customers = knownText(props, "customers_known", "customers_out", (n) => n.toLocaleString());
  return {
    kind: "outage",
    id: String(props.id ?? "outage"),
    title: text(props.utility_name) === NO_DATA ? text(props.region_name) : String(props.utility_name),
    subtitle: text(props.region_name),
    accent: "#F08A24",
    headline: customers === NO_DATA ? NO_DATA : `${customers} customers out`,
    tag: { label: String(props.severity ?? "outage"), color: "#F08A24" },
    metrics: [],
    rows: [
      { label: "Customers out", value: customers },
      { label: "Customers served", value: knownText(props, "served_known", "customers_served", (n) => n.toLocaleString()) },
      { label: "Share out", value: knownText(props, "pct_known", "pct_out", (n) => `${(n * 100).toFixed(2)}%`) },
      { label: "Cause", value: text(props.cause) },
      { label: "Crew", value: text(props.crew_status) },
      { label: "Started", value: text(props.started_at) },
      { label: "Estimated restoration", value: text(props.etr) },
      { label: "Precision", value: text(props.precision) },
      { label: "Updated", value: text(props.updated_at) },
    ],
    badges: [{ label: String(props.source ?? "outage"), href: props.source_url ? String(props.source_url) : undefined }],
    explainer: "Blank areas on the map have no outage feed. They are no data, not zero customers out.",
    ...base,
  };
}

function alertCard(props: Record<string, unknown>, base: CardBase): InspectedFeature {
  return {
    kind: "alert",
    id: String(props.id ?? "alert"),
    title: text(props.event),
    subtitle: text(props.region_name),
    accent: "#7EB6FF",
    headline: text(props.nws_severity),
    tag: { label: String(props.severity ?? "alert"), color: "#7EB6FF" },
    metrics: [],
    rows: [
      { label: "Event", value: text(props.event) },
      { label: "NWS severity", value: text(props.nws_severity) },
      { label: "Onset", value: text(props.started_at) },
      { label: "Expires", value: text(props.expires_at) },
      { label: "Issued", value: text(props.updated_at) },
      { label: "Office", value: text(props.sender) },
    ],
    badges: [{ label: "National Weather Service", href: "https://www.weather.gov" }],
    explainer: props.instruction ? String(props.instruction) : "NWS alert, polled about every 5 minutes. Not an NWS product, and not a real-time claim beyond that poll.",
    ...base,
  };
}

function fireCard(props: Record<string, unknown>, base: CardBase): InspectedFeature {
  return {
    kind: "wildfire",
    id: String(props.id ?? "fire"),
    title: text(props.incident_name),
    subtitle: text(props.region_name),
    accent: "#E85D04",
    headline: knownText(props, "acres_known", "acres", (n) => `${Math.round(n).toLocaleString()} acres`),
    tag: { label: "NIFC perimeter", color: "#E85D04" },
    metrics: [],
    rows: [
      { label: "GIS acres", value: knownText(props, "acres_known", "acres", (n) => Math.round(n).toLocaleString()) },
      { label: "Contained", value: text(props.contained_pct) === NO_DATA ? NO_DATA : `${props.contained_pct}%` },
      { label: "Cause", value: text(props.cause) },
      { label: "Type", value: text(props.incident_type) },
      { label: "Perimeter date", value: text(props.updated_at) },
    ],
    badges: [{ label: "NIFC WFIGS", href: "https://data-nifc.opendata.arcgis.com/" }],
    explainer: "Current interagency perimeter. NIFC updates about daily; TPL refreshes about hourly. Not a legal fire boundary.",
    ...base,
  };
}

function pspsCard(props: Record<string, unknown>, base: CardBase): InspectedFeature {
  return {
    kind: "psps",
    id: String(props.id ?? "psps"),
    title: text(props.circuit) === NO_DATA ? text(props.utility_name) : String(props.circuit),
    subtitle: text(props.region_name),
    accent: "#FF4FA3",
    headline: text(props.psps_status),
    tag: { label: "PSPS", color: "#FF4FA3" },
    metrics: [],
    rows: [
      { label: "Utility", value: text(props.utility_name) },
      { label: "Status", value: text(props.psps_status) },
      { label: "Customers", value: knownText(props, "customers_known", "customers_out", (n) => n.toLocaleString()) },
      { label: "Start", value: text(props.started_at) },
      { label: "Estimated restoration", value: text(props.etr) },
    ],
    badges: [{ label: String(props.utility_name ?? "PSPS"), href: props.source_url ? String(props.source_url) : undefined }],
    explainer: "Public Safety Power Shutoff from the utility layer. Utilities without a feed in this set are no data, not zero events.",
    ...base,
  };
}

function droughtCard(props: Record<string, unknown>, base: CardBase): InspectedFeature {
  const dm = props.dm == null ? NO_DATA : `D${props.dm}`;
  return {
    kind: "drought",
    id: String(props.id ?? "drought"),
    title: text(props.dm_label),
    subtitle: props.map_date ? `Map week ${props.map_date}` : "US Drought Monitor",
    accent: "#E07A2F",
    headline: dm,
    tag: { label: dm, color: "#E07A2F" },
    metrics: [],
    rows: [
      { label: "Class", value: text(props.dm_label) },
      { label: "Map date", value: text(props.map_date) },
    ],
    badges: [{ label: "droughtmonitor.unl.edu", href: "https://droughtmonitor.unl.edu" }],
    explainer: USDM_CREDIT,
    ...base,
  };
}

function stressCard(
  props: Record<string, unknown>,
  base: CardBase,
  map: MlMap,
  lngLat: { lng: number; lat: number },
): InspectedFeature {
  const level = String(props.stress_level ?? "unknown");
  let drought = NO_DATA;
  const droughtVisible = map.getLayer("live-drought-fill") && map.getLayoutProperty("live-drought-fill", "visibility") !== "none";
  if (droughtVisible) {
    const point = map.project([lngLat.lng, lngLat.lat]);
    const hits = map.queryRenderedFeatures(point, { layers: ["live-drought-fill"] });
    if (hits.length) drought = String(hits[0].properties?.dm_label ?? hits[0].properties?.dm ?? NO_DATA);
    else drought = "USDM None (not in D0–D4)";
  }
  const levelLabel = level === "unknown" ? NO_DATA : level;
  return {
    kind: "balancingAuthority",
    id: String(props.id ?? props.ba_code ?? "ba"),
    title: text(props.ba_name),
    subtitle: props.ba_code ? `BA ${props.ba_code}` : "BA code not matched to EIA-930",
    accent: levelColor(level),
    headline: levelLabel,
    tag: { label: level === "unknown" ? NO_DATA : level, color: levelColor(level) },
    metrics: [],
    rows: [
      { label: "TPL stress", value: levelLabel },
      { label: "Demand", value: knownText(props, "demand_known", "demand_mw", (n) => `${Math.round(n).toLocaleString()} MW`) },
      { label: "Demand source", value: text(props.demand_source) },
      { label: "Forecast", value: knownText(props, "forecast_known", "forecast_mw", (n) => `${Math.round(n).toLocaleString()} MW`) },
      { label: "Share of prior-year peak", value: knownText(props, "pct_known", "pct_of_peak", (n) => `${(n * 100).toFixed(1)}%`) },
      { label: "Prior-year peak", value: knownText(props, "peak_known", "prior_year_peak_mw", (n) => `${Math.round(n).toLocaleString()} MW`) },
      { label: "ISO notice", value: text(props.iso_detail) },
      { label: "Served-load drop", value: dropText(props.served_load_drop) },
      { label: "Cold or heat alert", value: props.heat_or_cold_alert == null ? NO_DATA : props.heat_or_cold_alert ? "Yes" : "No" },
      { label: "Drought at this point", value: drought },
      { label: "Updated", value: text(props.updated_at) },
    ],
    badges: [
      { label: "TPL thresholds" },
      ...(props.ba_code === "ERCO" ? [{ label: "ERCOT", href: "https://www.ercot.com/gridmktinfo/dashboards" }] : []),
      ...(props.ba_code === "CISO" ? [{ label: "CAISO outlook", href: "https://www.caiso.com/todays-outlook" }] : []),
    ],
    explainer: Number(props.ranking_excluded) === 1
      ? `${TPL_THRESHOLD_NOTE} TPL keeps ${props.ba_code} out of stress rankings because its historical ratios are noisy.`
      : String(props.threshold_note || TPL_THRESHOLD_NOTE),
    ...base,
  };
}
