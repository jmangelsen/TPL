import fs from "fs";
import path from "path";
import { LIVE_SOURCES, type LiveSourceId, type LiveSourceMeta } from "../../src/lib/liveCatalog.ts";

export const LIVE_DIR = path.join(process.cwd(), "data", "live");

export interface FeedEnvelope {
  id: string;
  label: string;
  fetched_at: string | null;
  ok: boolean;
  skipped: boolean;
  error: string | null;
  attribution: string;
  license: string;
  refresh_seconds: number;
  stale_after_seconds: number;
  cadence_note: string;
  coverage_note?: string;
  payload: FeatureCollection;
}

export interface FeatureCollection {
  type: "FeatureCollection";
  features: GeoFeature[];
  [key: string]: unknown;
}

export interface GeoFeature {
  type: "Feature";
  id?: string;
  geometry: GeoGeometry | null;
  properties: Record<string, unknown>;
}

export type GeoGeometry =
  | { type: "Point"; coordinates: number[] }
  | { type: "Polygon"; coordinates: number[][][] }
  | { type: "MultiPolygon"; coordinates: number[][][][] };

export function emptyCollection(): FeatureCollection {
  return { type: "FeatureCollection", features: [] };
}

export function envelopeFrom(meta: LiveSourceMeta, extra: Partial<FeedEnvelope> = {}): FeedEnvelope {
  return {
    id: meta.id,
    label: meta.label,
    fetched_at: null,
    ok: false,
    skipped: false,
    error: null,
    attribution: meta.attribution,
    license: meta.license,
    refresh_seconds: meta.refreshSeconds,
    stale_after_seconds: meta.staleAfterSeconds,
    cadence_note: meta.cadenceNote,
    payload: emptyCollection(),
    ...extra,
  };
}

function fileFor(id: string): string {
  return path.join(LIVE_DIR, `${id}.json`);
}

export function writeEnvelope(envelope: FeedEnvelope): void {
  fs.mkdirSync(LIVE_DIR, { recursive: true });
  const dest = fileFor(envelope.id);
  const tmp = `${dest}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(envelope));
  fs.renameSync(tmp, dest);
}

export function readEnvelope(id: string): FeedEnvelope | null {
  try {
    return JSON.parse(fs.readFileSync(fileFor(id), "utf8")) as FeedEnvelope;
  } catch {
    return null;
  }
}

export function isStale(envelope: FeedEnvelope | null, now = Date.now()): boolean {
  if (!envelope?.fetched_at || !envelope.ok) return true;
  const fetched = Date.parse(envelope.fetched_at);
  if (!Number.isFinite(fetched)) return true;
  return now - fetched > envelope.stale_after_seconds * 1000;
}

export function publicFeed(id: string, fallback: LiveSourceMeta): Record<string, unknown> {
  const envelope = readEnvelope(id) ?? envelopeFrom(fallback, { error: "no data" });
  const payload = envelope.payload ?? emptyCollection();
  return {
    ...payload,
    type: "FeatureCollection",
    features: Array.isArray(payload.features) ? payload.features : [],
    feed: envelope.id,
    label: envelope.label,
    fetched_at: envelope.fetched_at,
    ok: envelope.ok,
    skipped: envelope.skipped,
    stale: isStale(envelope),
    error: envelope.error,
    attribution: envelope.attribution,
    license: envelope.license,
    refresh_seconds: envelope.refresh_seconds,
    cadence_note: envelope.cadence_note,
    coverage_note: envelope.coverage_note ?? payload.coverage_note ?? null,
  };
}

export function sourceMeta(id: LiveSourceId): LiveSourceMeta {
  return LIVE_SOURCES[id];
}

export function rememberFailure(id: LiveSourceId, error: unknown): void {
  const meta = LIVE_SOURCES[id];
  const previous = readEnvelope(id);
  const message = error instanceof Error ? error.message : String(error);
  console.warn(`[live] ${id} failed: ${message}`);
  if (previous?.ok && previous.payload) {
    writeEnvelope({
      ...previous,
      ok: false,
      error: message,
    });
    return;
  }
  writeEnvelope(envelopeFrom(meta, { ok: false, error: message, fetched_at: null }));
}
