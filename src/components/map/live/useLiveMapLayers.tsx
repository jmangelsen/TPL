import { useEffect, useState, type RefObject } from "react";
import type { Map as MlMap } from "maplibre-gl";
import { LiveLayerPanel, type LiveLayerRow } from "./LiveLayerPanel";
import { syncDrapedSheets } from "../../../lib/terrain/mode3d";

const EMPTY = { type: "FeatureCollection" as const, features: [] as unknown[] };

const GROUPS: Record<string, string[]> = {
  outages: ["live-outages-fill", "live-outages-line", "live-outage-halo", "live-outage-points"],
  alerts: ["live-alerts-fill", "live-alerts-line"],
  fires: ["live-fires-fill", "live-fires-line"],
  psps: ["live-psps-fill", "live-psps-line"],
  drought: ["live-drought-fill"],
  stress: ["live-stress-fill", "live-stress-line"],
};

interface FeedPayload {
  features?: Array<{ properties?: Record<string, unknown> }>;
  fetched_at?: string | null;
  ok?: boolean;
  skipped?: boolean;
  stale?: boolean;
  error?: string | null;
  cadence_note?: string;
  coverage_note?: string;
  eia_note?: string;
}

function addGeoSource(map: MlMap, id: string, data: unknown) {
  const existing = map.getSource(id) as { setData?: (d: unknown) => void } | undefined;
  if (existing?.setData) existing.setData(data);
  else map.addSource(id, { type: "geojson", data: data as never });
}

function ensureLayers(map: MlMap) {
  const before = map.getLayer("plants-halo") ? "plants-halo" : undefined;
  const put = (layer: Record<string, unknown>) => {
    if (!map.getLayer(String(layer.id))) map.addLayer(layer as never, before);
  };

  if (!map.getSource("live-drought")) addGeoSource(map, "live-drought", EMPTY);
  if (!map.getSource("live-stress")) addGeoSource(map, "live-stress", EMPTY);
  if (!map.getSource("live-alerts")) addGeoSource(map, "live-alerts", EMPTY);
  if (!map.getSource("live-fires")) addGeoSource(map, "live-fires", EMPTY);
  if (!map.getSource("live-psps")) addGeoSource(map, "live-psps", EMPTY);
  if (!map.getSource("live-outages")) addGeoSource(map, "live-outages", EMPTY);

  put({
    id: "live-drought-fill",
    type: "fill",
    source: "live-drought",
    paint: {
      "fill-color": ["match", ["get", "dm"], 0, "#F6E27A", 1, "#F0B429", 2, "#E07A2F", 3, "#D64545", 4, "#7A1F2B", "#8a8a8a"],
      "fill-opacity": 0.28,
    },
  });
  put({
    id: "live-stress-fill",
    type: "fill",
    source: "live-stress",
    paint: {
      "fill-color": ["match", ["get", "stress_level"], "normal", "#3DDC97", "tight", "#F5A524", "emergency", "#FF5A5A", "#9AA0AE"],
      "fill-opacity": ["match", ["get", "stress_level"], "unknown", 0.16, 0.3],
    },
  });
  put({
    id: "live-stress-line",
    type: "line",
    source: "live-stress",
    paint: {
      "line-color": ["match", ["get", "stress_level"], "normal", "#3DDC97", "tight", "#F5A524", "emergency", "#FF5A5A", "#9AA0AE"],
      "line-width": 1.1,
      "line-opacity": 0.85,
    },
  });
  put({
    id: "live-alerts-fill",
    type: "fill",
    source: "live-alerts",
    filter: ["in", ["geometry-type"], ["literal", ["Polygon", "MultiPolygon"]]],
    paint: {
      "fill-color": ["match", ["get", "severity"], "emergency", "#FF5C7A", "severe", "#FF8A4C", "moderate", "#F0C14A", "#7EB6FF"],
      "fill-opacity": 0.14,
    },
  });
  put({
    id: "live-alerts-line",
    type: "line",
    source: "live-alerts",
    filter: ["in", ["geometry-type"], ["literal", ["Polygon", "MultiPolygon"]]],
    paint: {
      "line-color": ["match", ["get", "severity"], "emergency", "#FF5C7A", "severe", "#FF8A4C", "moderate", "#F0C14A", "#7EB6FF"],
      "line-width": 1.6,
      "line-opacity": 0.95,
    },
  });
  put({
    id: "live-fires-fill",
    type: "fill",
    source: "live-fires",
    paint: { "fill-color": "#E85D04", "fill-opacity": 0.45 },
  });
  put({
    id: "live-fires-line",
    type: "line",
    source: "live-fires",
    paint: { "line-color": "#FFB020", "line-width": 1.4 },
  });
  put({
    id: "live-psps-fill",
    type: "fill",
    source: "live-psps",
    filter: ["in", ["geometry-type"], ["literal", ["Polygon", "MultiPolygon"]]],
    paint: { "fill-color": "#FF4FA3", "fill-opacity": 0.18 },
  });
  put({
    id: "live-psps-line",
    type: "line",
    source: "live-psps",
    paint: { "line-color": "#FF4FA3", "line-width": 2, "line-dasharray": [2, 1.4] },
  });
  put({
    id: "live-outages-fill",
    type: "fill",
    source: "live-outages",
    filter: ["in", ["geometry-type"], ["literal", ["Polygon", "MultiPolygon"]]],
    paint: {
      "fill-color": [
        "case",
        ["==", ["get", "pct_known"], 1],
        ["interpolate", ["linear"], ["get", "pct_out"], 0, "#F6C945", 0.02, "#F08A24", 0.1, "#E23B2F", 0.3, "#8E1B14"],
        "#C4A35A",
      ],
      "fill-opacity": 0.45,
    },
  });
  put({
    id: "live-outages-line",
    type: "line",
    source: "live-outages",
    filter: ["in", ["geometry-type"], ["literal", ["Polygon", "MultiPolygon"]]],
    paint: { "line-color": "#F6C945", "line-width": 0.6, "line-opacity": 0.7 },
  });
  put({
    id: "live-outage-halo",
    type: "circle",
    source: "live-outages",
    filter: ["==", ["geometry-type"], "Point"],
    paint: {
      "circle-radius": ["interpolate", ["linear"], ["coalesce", ["get", "customers_out"], 1], 1, 7, 50, 11, 500, 16, 5000, 22],
      "circle-color": "#F08A24",
      "circle-opacity": 0.22,
      "circle-blur": 0.6,
    },
  });
  put({
    id: "live-outage-points",
    type: "circle",
    source: "live-outages",
    filter: ["==", ["geometry-type"], "Point"],
    paint: {
      "circle-radius": ["interpolate", ["linear"], ["coalesce", ["get", "customers_out"], 1], 1, 3.5, 50, 5, 500, 8, 5000, 12],
      "circle-color": "#FFB020",
      "circle-stroke-width": 1,
      "circle-stroke-color": "#2a1608",
    },
  });
  if (map.getTerrain()) syncDrapedSheets(map, true);
}

function stressSummary(feed: FeedPayload): string {
  const features = feed.features ?? [];
  if (!feed.fetched_at || !features.length) return "no data";
  const counts = { emergency: 0, tight: 0, normal: 0, unknown: 0 };
  for (const feature of features) {
    const level = String(feature.properties?.stress_level ?? "unknown");
    if (level === "emergency" || level === "tight" || level === "normal") counts[level] += 1;
    else counts.unknown += 1;
  }
  if (counts.emergency + counts.tight + counts.normal === 0) return "no data for every authority";
  return `${counts.emergency} emergency · ${counts.tight} tight · ${counts.normal} normal · ${counts.unknown} no data`;
}

function featureSummary(feed: FeedPayload, emptyLabel: string): string {
  if (feed.skipped) return "no data";
  if (!feed.fetched_at && !feed.ok) return "no data";
  const count = feed.features?.length ?? 0;
  if (!feed.ok && count === 0) return "no data";
  if (count === 0) return emptyLabel;
  return `${count} features in the feed`;
}

async function loadFeed(path: string): Promise<FeedPayload> {
  const response = await fetch(path, { cache: "no-store" });
  if (!response.ok) throw new Error(`${path} ${response.status}`);
  return response.json() as Promise<FeedPayload>;
}

export function useLiveMapLayers(mapRef: RefObject<MlMap | null>, mapLoaded: boolean) {
  const [on, setOn] = useState<Record<string, boolean>>({
    // Drought and balancing-authority fills cover whole regions. Leave them off
    // so the night basemap stays one dark ground; the panel can turn them on.
    outages: true, alerts: true, fires: true, psps: true, drought: false, stress: false,
  });
  const [rows, setRows] = useState<LiveLayerRow[]>([
    rowShell("outages", "Outages", "#F08A24", "ODIN, Xcel, and PG&E, about every 5 minutes."),
    rowShell("alerts", "Weather alerts", "#7EB6FF", "NWS, about every 5 minutes."),
    rowShell("fires", "Fire perimeters", "#E85D04", "NIFC, daily product, refreshed about hourly."),
    rowShell("psps", "PSPS areas", "#FF4FA3", "PG&E, SCE, and Xcel, about every 10 minutes."),
    rowShell("drought", "Drought", "#E07A2F", "US Drought Monitor, weekly map."),
    rowShell("stress", "Grid stress", "#F5A524", "TPL thresholds. EIA-930 hourly only if a key is set."),
  ]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded) return;
    let stop = false;
    const paint = () => {
      if (stop || !map.getStyle()) return;
      ensureLayers(map);
    };
    if (map.isStyleLoaded()) paint();
    else map.once("load", paint);

    const pull = async () => {
      if (stop || !map.getStyle()) return;
      ensureLayers(map);
      const entries = await Promise.all([
        pullOne(map, "live-outages", "/api/live/outages"),
        pullOne(map, "live-alerts", "/api/live/alerts"),
        pullOne(map, "live-fires", "/api/live/fires"),
        pullOne(map, "live-psps", "/api/live/psps"),
        pullOne(map, "live-drought", "/api/live/drought"),
        pullOne(map, "live-stress", "/api/live/stress"),
      ]);
      if (stop) return;
      if (map.getTerrain()) syncDrapedSheets(map, true);
      const [outages, alerts, fires, psps, drought, stress] = entries;
      setRows([
        toRow("outages", "Outages", "#F08A24", outages, featureSummary(outages, "No outage features in the feeds"), "ODIN, Xcel, and PG&E, about every 5 minutes. Blank areas are no data."),
        toRow("alerts", "Weather alerts", "#7EB6FF", alerts, featureSummary(alerts, "No grid-relevant alerts in the feed"), "NWS, about every 5 minutes."),
        toRow("fires", "Fire perimeters", "#E85D04", fires, featureSummary(fires, "No current perimeters in the feed"), "NIFC daily perimeters, refreshed about hourly."),
        toRow("psps", "PSPS areas", "#FF4FA3", psps, featureSummary(psps, "No active PSPS features in these utility layers"), "PG&E, SCE, and Xcel, about every 10 minutes."),
        toRow("drought", "Drought", "#E07A2F", drought, featureSummary(drought, "no data"), "Weekly US Drought Monitor, refreshed about every 12 hours."),
        toRow("stress", "Grid stress", "#F5A524", stress, stress.eia_note ? `${stressSummary(stress)}. ${stress.eia_note}` : stressSummary(stress), "TPL thresholds. Not an ISO or EIA rating."),
      ]);
    };

    void pull();
    const timer = setInterval(() => void pull(), 60_000);
    const pulse = setInterval(() => {
      if (!map.getLayer("live-outage-halo")) return;
      const scale = 1 + 0.35 * (0.5 + 0.5 * Math.sin(Date.now() / 450));
      map.setPaintProperty("live-outage-halo", "circle-radius", [
        "interpolate", ["linear"], ["coalesce", ["get", "customers_out"], 1],
        1, 7 * scale, 50, 11 * scale, 500, 16 * scale, 5000, 22 * scale,
      ]);
    }, 700);

    return () => {
      stop = true;
      clearInterval(timer);
      clearInterval(pulse);
    };
  }, [mapLoaded, mapRef]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded) return;
    for (const [group, layers] of Object.entries(GROUPS)) {
      const visibility = on[group] ? "visible" : "none";
      for (const id of layers) {
        if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", visibility);
      }
    }
  }, [on, mapLoaded, mapRef, rows]);

  const panel = (
    <LiveLayerPanel
      rows={rows.map((row) => ({ ...row, on: on[row.id] !== false }))}
      onToggle={(id) => setOn((prev) => ({ ...prev, [id]: !prev[id] }))}
    />
  );
  return panel;
}

function rowShell(id: string, label: string, color: string, cadence: string): LiveLayerRow {
  return {
    id, label, color, on: true, fetchedAt: null, ok: false, skipped: false, stale: true,
    error: null, count: 0, summary: "no data", cadence,
  };
}

async function pullOne(map: MlMap, sourceId: string, path: string): Promise<FeedPayload> {
  try {
    const feed = await loadFeed(path);
    addGeoSource(map, sourceId, feed);
    return feed;
  } catch {
    return { ok: false, fetched_at: null, error: "no data", features: [] };
  }
}

function toRow(id: string, label: string, color: string, feed: FeedPayload, summary: string, cadence: string): LiveLayerRow {
  return {
    id,
    label,
    color,
    on: true,
    fetchedAt: feed.fetched_at ?? null,
    ok: Boolean(feed.ok),
    skipped: Boolean(feed.skipped),
    stale: Boolean(feed.stale),
    error: feed.error ?? null,
    count: feed.features?.length ?? 0,
    summary,
    cadence,
  };
}
