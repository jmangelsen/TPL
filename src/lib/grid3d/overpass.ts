/**
 * Viewport-bounded OpenStreetMap power features.
 * Cached by a snapped bbox. Zoom gating lives in the caller (zoom >= 13).
 */

import { bboxContains, snapBBox, type BBox } from './geo';
import { OVERPASS_ENDPOINTS } from './sources';

export type OsmTags = Record<string, string>;

export type OsmNode = {
  id: number;
  lng: number;
  lat: number;
  tags: OsmTags;
  timestamp: string | null;
};

export type OsmWay = {
  id: number;
  tags: OsmTags;
  timestamp: string | null;
  nodeIds: number[];
};

export type OsmRelation = {
  id: number;
  tags: OsmTags;
  timestamp: string | null;
  members: { type: string; ref: number; role: string }[];
};

export type OsmExtract = {
  nodes: Map<number, OsmNode>;
  ways: OsmWay[];
  relations: OsmRelation[];
  /** ISO date of the OSM database the response was built from, when the server sent one. */
  osmBaseDate: string | null;
  endpoint: string;
};

type CacheEntry = { bbox: BBox; data: OsmExtract; at: number };

const cache: CacheEntry[] = [];
const CACHE_MS = 10 * 60 * 1000;
const MAX_CACHE = 8;

export function cachedOsm(bbox: BBox): OsmExtract | null {
  const now = Date.now();
  for (const entry of cache) {
    if (now - entry.at > CACHE_MS) continue;
    if (bboxContains(entry.bbox, bbox)) return entry.data;
  }
  return null;
}

export function rememberOsm(bbox: BBox, data: OsmExtract): void {
  cache.unshift({ bbox, data, at: Date.now() });
  if (cache.length > MAX_CACHE) cache.pop();
}

export function clearOsmCache(): void {
  cache.length = 0;
}

function queryFor(bbox: BBox): string {
  const box = `${bbox.south},${bbox.west},${bbox.north},${bbox.east}`;
  return `[out:json][timeout:25];
(
  way["power"="line"](${box});
  node["power"="tower"](${box});
  node["power"="pole"](${box});
  way["power"="plant"](${box});
  relation["power"="plant"](${box});
);
out body meta;
>;
out skel qt;`;
}

type RawEl = {
  type?: string;
  id?: number;
  lat?: number;
  lon?: number;
  tags?: OsmTags;
  timestamp?: string;
  nodes?: number[];
  members?: { type: string; ref: number; role: string }[];
};

export function parseOverpass(payload: unknown, endpoint: string): OsmExtract {
  const body = payload as { elements?: RawEl[]; osm3s?: { timestamp_osm_base?: string } };
  const elements = Array.isArray(body?.elements) ? body.elements : [];
  const nodes = new Map<number, OsmNode>();
  const ways: OsmWay[] = [];
  const relations: OsmRelation[] = [];
  for (const el of elements) {
    if (el.id == null) continue;
    if (el.type === 'node' && el.lat != null && el.lon != null) {
      const prev = nodes.get(el.id);
      nodes.set(el.id, {
        id: el.id,
        lng: el.lon,
        lat: el.lat,
        tags: { ...(prev?.tags || {}), ...(el.tags || {}) },
        timestamp: el.timestamp || prev?.timestamp || null,
      });
    } else if (el.type === 'way' && el.nodes) {
      const prev = ways.find((way) => way.id === el.id);
      if (prev) {
        prev.tags = { ...prev.tags, ...(el.tags || {}) };
        if (el.timestamp) prev.timestamp = el.timestamp;
      } else {
        ways.push({ id: el.id, tags: el.tags || {}, timestamp: el.timestamp || null, nodeIds: el.nodes });
      }
    } else if (el.type === 'relation') {
      relations.push({
        id: el.id,
        tags: el.tags || {},
        timestamp: el.timestamp || null,
        members: el.members || [],
      });
    }
  }
  const base = body?.osm3s?.timestamp_osm_base;
  const osmBaseDate = base && /^\d{4}-\d{2}-\d{2}/.test(base) ? base.slice(0, 10) : null;
  return { nodes, ways, relations, osmBaseDate, endpoint };
}

/** A hung mirror must not block the next one, or the USGS layers waiting beside it. */
const ENDPOINT_TIMEOUT_MS = 12_000;

async function postInterpreter(endpoint: string, query: string, signal: AbortSignal): Promise<unknown> {
  const response = await fetch(endpoint, {
    method: 'POST',
    // No charset parameter: that value is not CORS-safelisted and the browser
    // preflight fails against these public interpreters.
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: `data=${encodeURIComponent(query)}`,
    signal,
  });
  if (!response.ok) throw new Error(`${endpoint} ${response.status}`);
  const text = await response.text();
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`${endpoint} did not return JSON`);
  }
  if (json && typeof json === 'object' && 'error' in json && (json as { error?: unknown }).error) {
    throw new Error(String((json as { error: unknown }).error).slice(0, 180));
  }
  return json;
}

function endpointSignal(parent: AbortSignal, ms: number): { signal: AbortSignal; done: () => void; timedOut: () => boolean } {
  const ctrl = new AbortController();
  let timed = false;
  const timer = setTimeout(() => {
    timed = true;
    ctrl.abort();
  }, ms);
  const onAbort = () => ctrl.abort();
  if (parent.aborted) ctrl.abort();
  else parent.addEventListener('abort', onAbort, { once: true });
  return {
    signal: ctrl.signal,
    done: () => {
      clearTimeout(timer);
      parent.removeEventListener('abort', onAbort);
    },
    timedOut: () => timed && !parent.aborted,
  };
}

/** A replica with a broken database answers instantly with no date and no features. */
function replicaHealthy(data: OsmExtract): boolean {
  if (data.nodes.size || data.ways.length || data.relations.length) return true;
  return data.osmBaseDate != null;
}

export async function fetchOsm(bbox: BBox, signal: AbortSignal): Promise<OsmExtract> {
  const snapped = snapBBox(bbox);
  const hit = cachedOsm(snapped);
  if (hit) return hit;
  const query = queryFor(snapped);
  let last = 'OpenStreetMap request failed';
  for (const endpoint of OVERPASS_ENDPOINTS) {
    const attempt = endpointSignal(signal, ENDPOINT_TIMEOUT_MS);
    try {
      const json = await postInterpreter(endpoint, query, attempt.signal);
      const parsed = parseOverpass(json, endpoint);
      if (!replicaHealthy(parsed)) throw new Error(`${endpoint} returned an empty replica`);
      rememberOsm(snapped, parsed);
      return parsed;
    } catch (err) {
      if (signal.aborted) throw err;
      last = attempt.timedOut() ? `${endpoint} timed out` : err instanceof Error ? err.message : String(err);
    } finally {
      attempt.done();
    }
  }
  throw new Error(last);
}
