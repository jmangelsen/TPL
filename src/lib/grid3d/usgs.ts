/**
 * USGS wind turbines (USWTDB) and large solar arrays (USPVDB).
 * Both are public ArcGIS feature services. Viewport-bounded, cached.
 * A missing hub height or rotor diameter is left missing. It is not filled in.
 */

import { bboxContains, snapBBox, type BBox, type LngLat } from './geo';
import { isoDate, ymdDate } from './dates';
import { USPVDB_LAYER, USWTDB_LAYER } from './sources';

export type WindTurbine = {
  id: string;
  lng: number;
  lat: number;
  name: string;
  caseId: number | null;
  year: number | null;
  manufacturer: string | null;
  model: string | null;
  capacityKw: number | null;
  hubHeightM: number | null;
  rotorDiameterM: number | null;
  imageryDate: string | null;
  imagerySource: string | null;
  datasetDate: string | null;
};

export type SolarArray = {
  id: string;
  name: string;
  caseId: number | null;
  rings: LngLat[][];
  lng: number;
  lat: number;
  acMw: number | null;
  dcMw: number | null;
  year: number | null;
  state: string | null;
  tech: string | null;
  imageryDate: string | null;
  datasetDate: string | null;
};

type CacheEntry<T> = { bbox: BBox; rows: T[]; at: number };
const windCache: CacheEntry<WindTurbine>[] = [];
const solarCache: CacheEntry<SolarArray>[] = [];
const datasetDates = new Map<string, string | null>();
const CACHE_MS = 10 * 60 * 1000;

function fresh<T>(cache: CacheEntry<T>[], bbox: BBox): T[] | null {
  const now = Date.now();
  for (const entry of cache) {
    if (now - entry.at < CACHE_MS && bboxContains(entry.bbox, bbox)) return entry.rows;
  }
  return null;
}

function remember<T>(cache: CacheEntry<T>[], bbox: BBox, rows: T[]): void {
  cache.unshift({ bbox, rows, at: Date.now() });
  if (cache.length > 8) cache.pop();
}

function num(value: unknown): number | null {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n) || n <= -999) return null;
  return n;
}

function str(value: unknown): string | null {
  if (value == null) return null;
  const text = String(value).trim();
  return text ? text : null;
}

async function datasetDate(layerUrl: string, signal: AbortSignal): Promise<string | null> {
  if (datasetDates.has(layerUrl)) return datasetDates.get(layerUrl) ?? null;
  try {
    const response = await fetch(`${layerUrl}?f=json`, { signal });
    if (!response.ok) throw new Error(String(response.status));
    const body = await response.json() as { editingInfo?: { lastEditDate?: number } };
    const date = isoDate(body.editingInfo?.lastEditDate);
    datasetDates.set(layerUrl, date);
    return date;
  } catch (err) {
    if (signal.aborted) throw err;
    datasetDates.set(layerUrl, null);
    return null;
  }
}

type GeoFeature = {
  geometry?: { type?: string; coordinates?: unknown };
  properties?: Record<string, unknown>;
};

async function queryGeoJSON(layerUrl: string, bbox: BBox, outFields: string, signal: AbortSignal): Promise<GeoFeature[]> {
  const features: GeoFeature[] = [];
  for (let page = 0; page < 3; page++) {
    const params = new URLSearchParams({
      where: '1=1',
      geometry: `${bbox.west},${bbox.south},${bbox.east},${bbox.north}`,
      geometryType: 'esriGeometryEnvelope',
      inSR: '4326',
      outSR: '4326',
      spatialRel: 'esriSpatialRelIntersects',
      outFields,
      returnGeometry: 'true',
      f: 'geojson',
      resultRecordCount: '2000',
      resultOffset: String(page * 2000),
    });
    const response = await fetch(`${layerUrl}/query?${params}`, { signal });
    if (!response.ok) throw new Error(`${layerUrl} ${response.status}`);
    const body = await response.json() as { features?: GeoFeature[]; properties?: { exceededTransferLimit?: boolean } };
    const batch = body.features || [];
    features.push(...batch);
    const exceeded = Boolean((body as { exceededTransferLimit?: boolean }).exceededTransferLimit);
    if (batch.length < 2000 || !exceeded) break;
  }
  return features;
}

function asRings(geometry: GeoFeature['geometry']): LngLat[][] {
  if (!geometry?.coordinates) return [];
  const coords = geometry.coordinates as number[][][] | number[][][][];
  if (geometry.type === 'Polygon') {
    return (coords as number[][][]).map(ringOf).filter((ring) => ring.length >= 4);
  }
  if (geometry.type === 'MultiPolygon') {
    const rings: LngLat[][] = [];
    for (const poly of coords as number[][][][]) {
      for (const ring of poly) {
        const line = ringOf(ring);
        if (line.length >= 4) rings.push(line);
      }
    }
    return rings;
  }
  return [];
}

function ringOf(raw: number[][]): LngLat[] {
  return raw
    .filter((pair) => pair && Number.isFinite(pair[0]) && Number.isFinite(pair[1]))
    .map((pair) => [pair[0], pair[1]] as LngLat);
}

const WIND_FIELDS = 'case_id,p_name,p_year,t_manu,t_model,t_cap,t_hh,t_rd,t_img_date,t_img_src,ylat,xlong';

export async function fetchWindTurbines(bbox: BBox, signal: AbortSignal): Promise<WindTurbine[]> {
  const snapped = snapBBox(bbox, 0.05);
  const hit = fresh(windCache, snapped);
  if (hit) return hit.filter((row) => inside(row.lng, row.lat, bbox));
  const [updated, features] = await Promise.all([
    datasetDate(USWTDB_LAYER, signal),
    queryGeoJSON(USWTDB_LAYER, snapped, WIND_FIELDS, signal),
  ]);
  const rows: WindTurbine[] = [];
  for (const feature of features) {
    const p = feature.properties || {};
    const lng = num(p.xlong) ?? pointLng(feature);
    const lat = num(p.ylat) ?? pointLat(feature);
    if (lng == null || lat == null) continue;
    const hub = num(p.t_hh);
    const rotor = num(p.t_rd);
    rows.push({
      id: `uswtdb-${p.case_id ?? `${lng.toFixed(5)},${lat.toFixed(5)}`}`,
      lng,
      lat,
      name: str(p.p_name) || 'Wind turbine',
      caseId: num(p.case_id),
      year: num(p.p_year),
      manufacturer: str(p.t_manu),
      model: str(p.t_model),
      capacityKw: num(p.t_cap),
      hubHeightM: hub != null && hub > 5 && hub < 250 ? hub : null,
      rotorDiameterM: rotor != null && rotor > 5 && rotor < 280 ? rotor : null,
      imageryDate: isoDate(typeof p.t_img_date === 'number' ? p.t_img_date : Number(p.t_img_date)),
      imagerySource: str(p.t_img_src),
      datasetDate: updated,
    });
  }
  remember(windCache, snapped, rows);
  return rows.filter((row) => inside(row.lng, row.lat, bbox));
}

const SOLAR_FIELDS = 'case_id,p_name,p_year,p_cap_ac,p_cap_dc,p_state,p_tech_pri,p_img_date,ylat,xlong';

export async function fetchSolarArrays(bbox: BBox, signal: AbortSignal): Promise<SolarArray[]> {
  const snapped = snapBBox(bbox, 0.05);
  const hit = fresh(solarCache, snapped);
  if (hit) return hit.filter((row) => inside(row.lng, row.lat, bbox));
  const [updated, features] = await Promise.all([
    datasetDate(USPVDB_LAYER, signal),
    queryGeoJSON(USPVDB_LAYER, snapped, SOLAR_FIELDS, signal),
  ]);
  const rows: SolarArray[] = [];
  for (const feature of features) {
    const p = feature.properties || {};
    const rings = asRings(feature.geometry);
    const lng = num(p.xlong);
    const lat = num(p.ylat);
    if (!rings.length || lng == null || lat == null) continue;
    rows.push({
      id: `uspvdb-${p.case_id ?? `${lng.toFixed(4)},${lat.toFixed(4)}`}`,
      name: str(p.p_name) || 'Solar array',
      caseId: num(p.case_id),
      rings,
      lng,
      lat,
      acMw: num(p.p_cap_ac),
      dcMw: num(p.p_cap_dc),
      year: num(p.p_year),
      state: str(p.p_state),
      tech: str(p.p_tech_pri),
      imageryDate: ymdDate(p.p_img_date as number | string | null),
      datasetDate: updated,
    });
  }
  remember(solarCache, snapped, rows);
  return rows.filter((row) => inside(row.lng, row.lat, bbox));
}

function inside(lng: number, lat: number, bbox: BBox): boolean {
  return lng >= bbox.west && lng <= bbox.east && lat >= bbox.south && lat <= bbox.north;
}

function pointLng(feature: GeoFeature): number | null {
  const coords = feature.geometry?.coordinates;
  return Array.isArray(coords) && typeof coords[0] === 'number' ? coords[0] : null;
}

function pointLat(feature: GeoFeature): number | null {
  const coords = feature.geometry?.coordinates;
  return Array.isArray(coords) && typeof coords[1] === 'number' ? coords[1] : null;
}
