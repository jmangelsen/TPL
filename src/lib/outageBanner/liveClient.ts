import { LIVE_FEED_KEYS, type LiveFeature, type LiveFeed, type LiveSnapshot } from './types';

const SNAPSHOT_PATH = '/api/live/snapshot';

/**
 * Read GET /api/live/snapshot. A missing route, an HTTP error, or a body that
 * is not `{ generated_at, feeds }` returns null. Callers show no banner then.
 * This never substitutes a sample event.
 */
export async function fetchLiveSnapshot(signal?: AbortSignal): Promise<LiveSnapshot | null> {
  try {
    const response = await fetch(SNAPSHOT_PATH, {
      signal,
      headers: { accept: 'application/json' },
    });
    if (!response.ok) return null;
    const contentType = response.headers.get('content-type') || '';
    if (contentType && !contentType.includes('json')) return null;
    const body: unknown = await response.json();
    return parseLiveSnapshot(body);
  } catch {
    return null;
  }
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function parseFeed(value: unknown): LiveFeed | null {
  if (!value || typeof value !== 'object') return null;
  const record = value as Record<string, unknown>;
  const looksLikeFeed = Array.isArray(record.features)
    || typeof record.ok === 'boolean'
    || typeof record.feed === 'string'
    || typeof record.error === 'string';
  if (!looksLikeFeed) return null;
  return {
    type: text(record.type),
    features: Array.isArray(record.features) ? record.features as LiveFeature[] : [],
    feed: text(record.feed),
    label: text(record.label),
    fetched_at: typeof record.fetched_at === 'string' ? record.fetched_at : null,
    ok: typeof record.ok === 'boolean' ? record.ok : undefined,
    skipped: record.skipped === true,
    stale: record.stale === true,
    error: typeof record.error === 'string' ? record.error : record.error == null ? null : String(record.error),
    attribution: text(record.attribution),
    license: text(record.license),
    refresh_seconds: typeof record.refresh_seconds === 'number' ? record.refresh_seconds : undefined,
    cadence_note: text(record.cadence_note),
    coverage_note: text(record.coverage_note),
  };
}

/** Accept only the snapshot envelope the live routes actually return. */
export function parseLiveSnapshot(body: unknown): LiveSnapshot | null {
  if (!body || typeof body !== 'object') return null;
  const root = body as Record<string, unknown>;
  if (!root.feeds || typeof root.feeds !== 'object') return null;
  const raw = root.feeds as Record<string, unknown>;
  const feeds: LiveSnapshot['feeds'] = {};
  for (const key of LIVE_FEED_KEYS) {
    const feed = parseFeed(raw[key]);
    if (feed) feeds[key] = feed;
  }
  if (!Object.keys(feeds).length) return null;
  return {
    generated_at: typeof root.generated_at === 'string' ? root.generated_at : null,
    feeds,
  };
}

/** Production builds drop this import. A non-dev call returns null. */
export async function loadDevFixture(): Promise<LiveSnapshot | null> {
  if (!import.meta.env.DEV) return null;
  const mod = await import('./fixtures/devFixture');
  return mod.DEV_FIXTURE_SNAPSHOT;
}
