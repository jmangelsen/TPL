import { LIVE_SOURCES, type LiveSourceId } from "../../src/lib/liveCatalog.ts";
import { isStale, publicFeed, readEnvelope } from "./cache.ts";
import { isoNow } from "./geometry.ts";

type App = { get: (path: string, handler: (req: unknown, res: LiveResponse) => void) => void };

interface LiveResponse {
  setHeader: (name: string, value: string) => void;
  json: (body: unknown) => void;
}

const ROUTES: Array<{ path: string; file: string; meta: LiveSourceId }> = [
  { path: "/api/live/outages", file: "outages", meta: "odin" },
  { path: "/api/live/alerts", file: "nws", meta: "nws" },
  { path: "/api/live/fires", file: "nifc", meta: "nifc" },
  { path: "/api/live/psps", file: "psps", meta: "psps" },
  { path: "/api/live/drought", file: "usdm", meta: "usdm" },
  { path: "/api/live/stress", file: "stress", meta: "eia930" },
];

function send(res: LiveResponse, body: unknown): void {
  res.setHeader("Cache-Control", "no-store");
  res.json(body);
}

export function registerLiveRoutes(app: App): void {
  for (const route of ROUTES) {
    app.get(route.path, (_req, res) => {
      send(res, publicFeed(route.file, LIVE_SOURCES[route.meta]));
    });
  }

  app.get("/api/live/status", (_req, res) => {
    const sources = Object.values(LIVE_SOURCES).map((meta) => {
      const envelope = readEnvelope(meta.id);
      const rowCount = Array.isArray(envelope?.payload?.rows) ? envelope.payload.rows.length : 0;
      const count = Math.max(envelope?.payload?.features?.length ?? 0, rowCount);
      return {
        id: meta.id,
        label: meta.label,
        fetched_at: envelope?.fetched_at ?? null,
        ok: envelope?.ok ?? false,
        skipped: envelope?.skipped ?? false,
        stale: isStale(envelope),
        error: envelope?.error ?? (envelope ? null : "no data"),
        feature_count: count,
        refresh_seconds: meta.refreshSeconds,
        cadence_note: meta.cadenceNote,
        attribution: meta.attribution,
        license: meta.license,
      };
    });
    send(res, { generated_at: isoNow(), sources });
  });

  app.get("/api/live/snapshot", (_req, res) => {
    const feeds: Record<string, unknown> = {};
    for (const route of ROUTES) {
      const name = route.path.split("/").pop() as string;
      feeds[name] = publicFeed(route.file, LIVE_SOURCES[route.meta]);
    }
    send(res, { generated_at: isoNow(), feeds });
  });
}
