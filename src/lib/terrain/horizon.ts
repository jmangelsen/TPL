/**
 * Real horizon content within 75 miles.
 *
 * Peaks and ridges: OpenStreetMap natural=peak and natural=ridge (US names
 * are largely the GNIS import). Elevations are the OSM ele tag.
 * Skylines: OpenStreetMap building footprints with height or building:levels.
 * No synthetic mountains and no invented towers.
 *
 * The terrain mesh is MapLibre's mercator DEM, so a full earth-curvature drop
 * would bury a skyline the mountains themselves still draw. The crown loses
 * part of that drop and never less than 45% of its tagged height, then fades
 * with distance. The depth buffer occludes anything behind a ridge.
 */

import { OVERPASS_ENDPOINTS } from '../grid3d/sources';
import { keepVisibleLabels, labelBox, placeLabelBoxes, setPeakLabelBoxes } from '../map/labelCollision';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { cssLabelSize, groundToScreen, type StreetView } from './streetLabels';
import { haversineMeters } from './analysis';

export const HORIZON_MILES = 75;
export const HORIZON_M = HORIZON_MILES * 1609.344;
const EARTH_R_M = 6371008.8;
const SKYLINE_MIN_M = 40;
const SKYLINE_CAP = 120;
const PER_CITY = 24;

const ENDPOINTS = [
  ...OVERPASS_ENDPOINTS,
  'https://overpass-api.de/api/interpreter',
];

/** Names a Front Range view should keep when OSM returns them. */
const LANDMARK = /flatiron|longs|meeker|indian peak|arapaho|navajo|audubon|chiefs head|bear peak|green mountain|sanitas|flagstaff|mount evans|grays peak|torreys/i;

export interface HorizonPeak {
  id: string;
  lng: number;
  lat: number;
  name: string;
  eleM: number | null;
  feet: number | null;
  kind: 'peak' | 'ridge';
}

export interface HorizonBuilding {
  id: string;
  ring: [number, number][];
  heightM: number;
  lng: number;
  lat: number;
  name: string;
}

export interface HorizonPack {
  peaks: HorizonPeak[];
  buildings: HorizonBuilding[];
  source: string;
}

export const HORIZON_SOURCE =
  'Peaks and ridges: OpenStreetMap natural=peak and natural=ridge (ele tag; US names follow GNIS). ' +
  'Skylines: OpenStreetMap building height and building:levels.';

export function earthDropM(distanceM: number): number {
  const d = Math.max(0, distanceM);
  return (d * d) / (2 * EARTH_R_M);
}

/**
 * Tagged height, pulled toward the curved horizon.
 * The result stays at least 45% of the tagged height and at least 18 m,
 * so a downtown past the geometric horizon is still a skyline, not a cull.
 */
export function apparentHeightM(heightM: number, distanceM: number): number {
  const tagged = Math.max(0, heightM);
  const shortened = tagged - earthDropM(distanceM) * 0.35;
  const floor = Math.max(18, tagged * 0.45);
  return Math.max(floor, Math.min(tagged, shortened));
}

/** 1 near the camera, about 0.36 at 75 miles. */
export function skylineOpacity(distanceM: number): number {
  const t = Math.min(1, Math.max(0, distanceM / HORIZON_M));
  return 0.92 - t * 0.56;
}

export function parseElevation(raw: string | undefined): { meters: number; feet: number } | null {
  if (!raw) return null;
  const n = Number.parseFloat(raw.replace(/,/g, ''));
  if (!Number.isFinite(n) || n <= 0) return null;
  const feet = /ft|feet|'/i.test(raw) || n > 5000;
  if (feet) return { feet: Math.round(n), meters: n * 0.3048 };
  return { meters: n, feet: Math.round(n * 3.280839895) };
}

export function parseBuildingHeightM(tags: Record<string, string>): number | null {
  const raw = tags.height ?? '';
  const n = Number.parseFloat(raw.replace(/,/g, ''));
  if (Number.isFinite(n) && n > 0) {
    const meters = /ft|feet|'/i.test(raw) ? n * 0.3048 : n;
    if (meters >= SKYLINE_MIN_M) return meters;
  }
  const levels = Number.parseFloat(tags['building:levels'] ?? '');
  if (Number.isFinite(levels) && levels >= 12) return levels * 3.2;
  return null;
}

export function peakLabel(peak: { name: string; feet: number | null }): string {
  if (peak.feet == null) return peak.name;
  const grouped = String(peak.feet).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${peak.name} ${grouped} ft`;
}

export function lowPolyRing(ring: readonly [number, number][], maxVerts = 6): [number, number][] {
  const open = ring.length > 1
    && ring[0][0] === ring[ring.length - 1][0]
    && ring[0][1] === ring[ring.length - 1][1]
    ? ring.slice(0, -1)
    : [...ring];
  if (open.length <= maxVerts) return open;
  const step = open.length / maxVerts;
  const out: [number, number][] = [];
  for (let i = 0; i < maxVerts; i++) out.push(open[Math.floor(i * step)]);
  return out;
}

interface RawEl {
  type?: string;
  id?: number;
  lat?: number;
  lon?: number;
  tags?: Record<string, string>;
  geometry?: { lat?: number; lon?: number }[];
}

function ringOf(el: RawEl): [number, number][] {
  const pts = (el.geometry ?? [])
    .filter((p) => Number.isFinite(p.lon) && Number.isFinite(p.lat))
    .map((p) => [p.lon as number, p.lat as number] as [number, number]);
  return pts;
}

function centroid(ring: readonly [number, number][]): [number, number] | null {
  if (!ring.length) return null;
  let x = 0;
  let y = 0;
  for (const p of ring) {
    x += p[0];
    y += p[1];
  }
  return [x / ring.length, y / ring.length];
}

export function parseHorizon(payload: unknown): HorizonPack {
  const elements = (payload as { elements?: RawEl[] } | null)?.elements;
  const rows = Array.isArray(elements) ? elements : [];
  const peaks: HorizonPeak[] = [];
  const buildings: HorizonBuilding[] = [];
  const seenBuildings = new Set<string>();
  for (const el of rows) {
    if (el.id == null) continue;
    const tags = el.tags ?? {};
    const name = (tags.name || '').trim();
    if (el.type === 'node' && tags.natural === 'peak' && name && el.lon != null && el.lat != null) {
      const ele = parseElevation(tags['ele:ft'] ? `${tags['ele:ft']} ft` : tags.ele);
      peaks.push({
        id: `peak/${el.id}`,
        lng: el.lon,
        lat: el.lat,
        name,
        eleM: ele?.meters ?? null,
        feet: ele?.feet ?? null,
        kind: 'peak',
      });
      continue;
    }
    if (el.type !== 'way') continue;
    const ring = ringOf(el);
    const at = centroid(ring);
    if (!at) continue;
    if (tags.natural === 'ridge' && name) {
      const ele = parseElevation(tags['ele:ft'] ? `${tags['ele:ft']} ft` : tags.ele);
      peaks.push({
        id: `ridge/${el.id}`,
        lng: at[0],
        lat: at[1],
        name,
        eleM: ele?.meters ?? null,
        feet: ele?.feet ?? null,
        kind: 'ridge',
      });
      continue;
    }
    const heightM = parseBuildingHeightM(tags);
    if (heightM == null) continue;
    const id = `way/${el.id}`;
    if (seenBuildings.has(id)) continue;
    seenBuildings.add(id);
    const simple = lowPolyRing(ring, 6);
    if (simple.length < 3) continue;
    buildings.push({ id, ring: simple, heightM, lng: at[0], lat: at[1], name });
  }
  peaks.sort((a, b) => (b.eleM ?? 0) - (a.eleM ?? 0));
  buildings.sort((a, b) => b.heightM - a.heightM);
  return {
    peaks: peaks.slice(0, 80),
    buildings: buildings.slice(0, 500),
    source: HORIZON_SOURCE,
  };
}

export function selectPeaks(peaks: readonly HorizonPeak[], lng: number, lat: number, limit = 16): HorizonPeak[] {
  const inRange = peaks.filter((peak) => haversineMeters([lng, lat], [peak.lng, peak.lat]) <= HORIZON_M);
  const rank = (peak: HorizonPeak) => (peak.eleM ?? 0) + (LANDMARK.test(peak.name) ? 800 : 0);
  inRange.sort((a, b) => rank(b) - rank(a));
  const forced = inRange.filter((peak) => LANDMARK.test(peak.name));
  const rest = inRange.filter((peak) => !LANDMARK.test(peak.name));
  const merged: HorizonPeak[] = [];
  const seen = new Set<string>();
  for (const peak of [...forced, ...rest]) {
    if (seen.has(peak.id)) continue;
    seen.add(peak.id);
    merged.push(peak);
    if (merged.length >= limit) break;
  }
  return merged;
}

/** Top buildings per ~8 km city cell, outside the near mass radius, inside 75 miles. */
export function selectSkyline(
  buildings: readonly HorizonBuilding[],
  lng: number,
  lat: number,
  minDistanceM: number,
): HorizonBuilding[] {
  const grouped = new Map<string, HorizonBuilding[]>();
  for (const building of buildings) {
    const dist = haversineMeters([lng, lat], [building.lng, building.lat]);
    if (dist < minDistanceM || dist > HORIZON_M || building.heightM < SKYLINE_MIN_M) continue;
    const key = `${Math.round(building.lng / 0.08)}:${Math.round(building.lat / 0.08)}`;
    const list = grouped.get(key);
    if (list) list.push(building);
    else grouped.set(key, [building]);
  }
  const out: HorizonBuilding[] = [];
  for (const list of grouped.values()) {
    list.sort((a, b) => b.heightM - a.heightM);
    out.push(...list.slice(0, PER_CITY));
  }
  out.sort((a, b) => b.heightM - a.heightM);
  return out.slice(0, SKYLINE_CAP);
}

export interface SkylineDraw {
  ring: [number, number, number][];
  heightM: number;
  color: [number, number, number, number];
}

export function buildSkyline(
  buildings: readonly HorizonBuilding[],
  originLng: number,
  originLat: number,
  minDistanceM: number,
  night: number,
  terrain: (lng: number, lat: number) => number | null,
): SkylineDraw[] {
  const picked = selectSkyline(buildings, originLng, originLat, minDistanceM);
  const draws: SkylineDraw[] = [];
  for (const building of picked) {
    const dist = haversineMeters([originLng, originLat], [building.lng, building.lat]);
    let z = terrain(building.lng, building.lat);
    if (z == null) {
      for (const point of building.ring) {
        z = terrain(point[0], point[1]);
        if (z != null) break;
      }
    }
    if (z == null || !Number.isFinite(z)) continue;
    const alpha = Math.round(skylineOpacity(dist) * 255);
    const color: [number, number, number, number] = night >= 0.35
      ? [118, 126, 136, alpha]
      : [166, 160, 148, alpha];
    draws.push({
      ring: building.ring.map(([lng, lat]) => [lng, lat, z as number]),
      heightM: apparentHeightM(building.heightM, dist),
      color,
    });
  }
  return draws;
}

function queryFor(lat: number, lng: number): string {
  const around = `around:${Math.round(HORIZON_M)},${lat},${lng}`;
  return `[out:json][timeout:25];
(
  node["natural"="peak"]["name"](${around});
  way["natural"="ridge"]["name"](${around});
  way["building"]["height"](${around})(if:number(t["height"])>=40);
  way["building"]["building:levels"](${around})(if:number(t["building:levels"])>=12);
);
out tags geom;`;
}

const fetched = new Map<string, { at: number; pack: HorizonPack }>();
const FETCH_MS = 30 * 60 * 1000;

async function interpret(query: string, signal: AbortSignal): Promise<unknown> {
  let last: unknown = null;
  for (const endpoint of ENDPOINTS) {
    if (signal.aborted) break;
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        body: query,
        signal,
        headers: {
          'Content-Type': 'text/plain',
          Accept: 'application/json',
          'User-Agent': 'TPL-horizon/1.0 (local energy map)',
        },
      });
      if (!res.ok) continue;
      return await res.json();
    } catch (err) {
      last = err;
    }
  }
  throw last instanceof Error ? last : new Error('horizon lookup failed');
}

export async function fetchHorizon(lng: number, lat: number, signal?: AbortSignal): Promise<HorizonPack> {
  const key = `${lng.toFixed(1)}|${lat.toFixed(1)}`;
  const hit = fetched.get(key);
  if (hit && Date.now() - hit.at < FETCH_MS) return hit.pack;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 28000);
  const onAbort = () => controller.abort();
  signal?.addEventListener('abort', onAbort);
  const around = `around:${Math.round(HORIZON_M)},${lat},${lng}`;
  const peaksOnly = `[out:json][timeout:20];
(
  node["natural"="peak"]["name"](${around});
  way["natural"="ridge"]["name"](${around});
);
out tags geom;`;
  try {
    let payload: unknown;
    try {
      payload = await interpret(queryFor(lat, lng), controller.signal);
    } catch {
      payload = await interpret(peaksOnly, controller.signal);
    }
    const pack = parseHorizon(payload);
    fetched.set(key, { at: Date.now(), pack });
    return pack;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

let pack: HorizonPack | null = null;
let packKey = '';
let pendingKey = '';

export function currentHorizon(): HorizonPack | null {
  return pack;
}

export function horizonRevision(): string {
  return pack ? `${packKey}:${pack.peaks.length}:${pack.buildings.length}` : '0';
}

function asPack(body: unknown): HorizonPack | null {
  if (!body || typeof body !== 'object') return null;
  const row = body as Partial<HorizonPack>;
  if (!Array.isArray(row.peaks) || !Array.isArray(row.buildings)) return null;
  return {
    peaks: row.peaks,
    buildings: row.buildings,
    source: row.source || HORIZON_SOURCE,
  };
}

export function requestHorizon(lng: number, lat: number, onReady: () => void): void {
  const next = `${lng.toFixed(1)}|${lat.toFixed(1)}`;
  if (next === packKey && pack) return;
  if (pendingKey === next) return;
  pendingKey = next;
  void (async () => {
    try {
      const res = await fetch(`/api/horizon?lng=${encodeURIComponent(String(lng))}&lat=${encodeURIComponent(String(lat))}`);
      const body = res.ok ? await res.json() : await fetchHorizon(lng, lat);
      if (pendingKey !== next) return;
      const nextPack = asPack(body);
      if (!nextPack) {
        pendingKey = '';
        return;
      }
      pack = nextPack;
      packKey = next;
      pendingKey = '';
      onReady();
    } catch {
      if (pendingKey === next) pendingKey = '';
    }
  })();
}

const PEAK_LAYER = 'tpl-peaks';
let peakDrawn = '';

/** Named peaks and ridges, collided with place notes and clipped at the screen edge. */
export function syncPeakLayer(map: MapLibreMap): void {
  const data = currentHorizon();
  if (!data || !map.getSource || !map.addSource) {
    setPeakLabelBoxes([]);
    return;
  }
  const center = map.getCenter();
  const canvas = map.getCanvas();
  const size = cssLabelSize(canvas?.clientWidth || 0, canvas?.clientHeight || 0, canvas?.width || 0, canvas?.height || 0);
  const view: StreetView = {
    centerLng: center.lng,
    centerLat: center.lat,
    zoom: map.getZoom(),
    pitch: map.getPitch(),
    bearing: map.getBearing(),
    width: size.width,
    height: size.height,
  };
  const selected = selectPeaks(data.peaks, center.lng, center.lat);
  const projected = [];
  for (const peak of selected) {
    const screen = groundToScreen(peak.lng, peak.lat, view);
    if (!screen || screen.persp < 0.15) continue;
    projected.push({
      peak,
      text: peakLabel(peak),
      x: screen.x,
      y: screen.y,
      sizePx: 13,
    });
  }
  const kept = keepVisibleLabels(projected, view.width, view.height, placeLabelBoxes(), 8);
  setPeakLabelBoxes(kept.map((row) => labelBox(row.x, row.y, row.text, row.sizePx)));
  const stamp = `${horizonRevision()}|${center.lng.toFixed(2)}|${center.lat.toFixed(2)}|${view.zoom.toFixed(1)}|${view.pitch.toFixed(0)}|${kept.length}`;
  if (stamp === peakDrawn) return;
  peakDrawn = stamp;
  let font = ['Noto Sans Regular'];
  const styled = (map.getStyle()?.layers ?? []) as { type?: string; layout?: { 'text-font'?: string[] } }[];
  for (const layer of styled) {
    const family = layer.layout?.['text-font'];
    if (layer.type === 'symbol' && Array.isArray(family) && family.length) {
      font = family;
      break;
    }
  }
  const geojson = {
    type: 'FeatureCollection' as const,
    features: kept.map((row) => ({
      type: 'Feature' as const,
      properties: { text: row.text, kind: row.peak.kind },
      geometry: { type: 'Point' as const, coordinates: [row.peak.lng, row.peak.lat] as [number, number] },
    })),
  };
  try {
    const source = map.getSource(PEAK_LAYER) as { setData?: (data: typeof geojson) => void } | undefined;
    if (source?.setData) source.setData(geojson);
    else {
      map.addSource(PEAK_LAYER, {
        type: 'geojson',
        data: geojson,
        attribution: 'Peaks: © OpenStreetMap natural=peak and natural=ridge',
      });
    }
    const layout: Record<string, unknown> = {
      'text-field': ['get', 'text'],
      'text-font': font,
      'text-size': 13,
      'text-padding': 12,
      'text-max-width': 14,
      'text-optional': true,
      'text-allow-overlap': false,
      'text-ignore-placement': false,
      'symbol-avoid-edges': true,
      'text-keep-upright': true,
      'text-pitch-alignment': 'viewport',
      'text-anchor': 'top',
      'text-offset': [0, 0.4],
    };
    const paint: Record<string, unknown> = {
      'text-color': '#f4f1ea',
      'text-halo-color': '#14181c',
      'text-halo-width': 1.8,
    };
    if (!map.getLayer?.(PEAK_LAYER)) {
      map.addLayer?.({ id: PEAK_LAYER, type: 'symbol', source: PEAK_LAYER, minzoom: 8, layout, paint });
    } else {
      for (const [name, value] of Object.entries(layout)) map.setLayoutProperty(PEAK_LAYER, name as never, value as never);
      for (const [name, value] of Object.entries(paint)) map.setPaintProperty(PEAK_LAYER, name as never, value as never);
    }
  } catch {
    peakDrawn = '';
  }
}

export function clearPeakLayer(map: MapLibreMap): void {
  peakDrawn = '';
  setPeakLabelBoxes([]);
  try { if (map.getLayer?.(PEAK_LAYER)) map.removeLayer?.(PEAK_LAYER); } catch { /* already gone */ }
  try { if (map.getSource?.(PEAK_LAYER)) map.removeSource?.(PEAK_LAYER); } catch { /* already gone */ }
}

