import type { LineString, MultiLineString, Point } from 'geojson';
import type { LonLat } from './footprint';

export interface RawFeature {
  geometry?: { type: string; coordinates: unknown } | null;
  properties?: Record<string, unknown> | null;
  /** Set by mergeSplitLines. Not a tile property. */
  pieceCount?: number;
}

export interface NearbySub {
  name: string;
  city: string;
  state: string;
  miles: number;
  voltageKv: number | null;
  objectId: string | null;
  lng: number;
  lat: number;
}

/** Explicit search radius for lines and substations. The probe viewport has to cover it. */
export const LINE_SEARCH_MILES = 80;
export const SUB_SEARCH_MILES = 80;

export interface NearbyLine {
  miles: number;
  voltageKv: number | null;
  owner: string;
  status: string;
  objectId: string | null;
  /** Tile-clipped pieces of this OBJECTID that were joined before measuring. */
  pieces: number;
  geometry: LineString | MultiLineString | null;
}

export interface NearbyPlant {
  name: string;
  miles: number;
  capacityMw: number;
  fuel: string;
}

export interface NearbyDc {
  name: string;
  miles: number;
  type: string;
  status: string;
  powerDrawMw: number | null;
  /** From buildDataCenterProfile. Unsourced facts are the word Unknown. */
  profilePower: string | null;
  profileStatus: string | null;
  profileSources: string | null;
  profileNote: string | null;
}

const MILES_PER_METER = 1 / 1609.344;

export function readKv(props: Record<string, unknown> | null | undefined): number | null {
  if (!props) return null;
  const raw = props.VOLTAGE ?? props.voltageKV ?? props.MAX_VOLT;
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(n) || n < 60 || n > 1200) return null;
  return Math.round(n);
}

export function milesBetween(a: LonLat, b: LonLat): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b[1] - a[1]);
  const dLng = toRad(b[0] - a[0]);
  const lat1 = toRad(a[1]);
  const lat2 = toRad(b[1]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 3958.7613 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

function localMeters(origin: LonLat, point: LonLat): [number, number] {
  const lat = (origin[1] * Math.PI) / 180;
  const mLat = 111320;
  const mLng = 111320 * Math.cos(lat);
  return [(point[0] - origin[0]) * mLng, (point[1] - origin[1]) * mLat];
}

function pointToSegmentMeters(ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.hypot(ax, ay);
  const t = Math.max(0, Math.min(1, (-ax * dx + -ay * dy) / len2));
  return Math.hypot(ax + t * dx, ay + t * dy);
}

function milesToPath(origin: LonLat, path: LonLat[]): number {
  if (path.length === 0) return Infinity;
  if (path.length === 1) return milesBetween(origin, path[0]);
  const pts = path.map((p) => localMeters(origin, p));
  let best = Infinity;
  for (let i = 1; i < pts.length; i++) {
    const d = pointToSegmentMeters(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]);
    if (d < best) best = d;
  }
  return best * MILES_PER_METER;
}

function pathsOf(geometry: RawFeature['geometry']): LonLat[][] {
  if (!geometry) return [];
  if (geometry.type === 'LineString') return [geometry.coordinates as LonLat[]];
  if (geometry.type === 'MultiLineString') return geometry.coordinates as LonLat[][];
  if (geometry.type === 'Point') return [[geometry.coordinates as LonLat]];
  return [];
}

function coordKey(point: LonLat): string {
  return `${point[0].toFixed(5)},${point[1].toFixed(5)}`;
}

function pathKey(path: LonLat[]): string {
  const forward = path.map(coordKey).join('|');
  const reverse = [...path].reverse().map(coordKey).join('|');
  return forward < reverse ? forward : reverse;
}

/**
 * Power tiles clip each HIFLD line at tile edges, and a buffered tile can
 * return the same OBJECTID more than once. Join those pieces so one circuit
 * is measured and drawn once. Distinct OBJECTIDs stay distinct, including
 * parallel circuits that share a voltage.
 */
export function mergeSplitLines(features: RawFeature[]): RawFeature[] {
  const groups = new Map<string, RawFeature[]>();
  const passthrough: RawFeature[] = [];
  features.forEach((feature, index) => {
    const type = feature.geometry?.type;
    if (type !== 'LineString' && type !== 'MultiLineString') {
      passthrough.push(feature);
      return;
    }
    const id = asId(feature.properties?.OBJECTID ?? feature.properties?.id);
    const key = id ?? `unkeyed-${index}`;
    const list = groups.get(key);
    if (list) list.push(feature);
    else groups.set(key, [feature]);
  });

  const merged: RawFeature[] = [];
  for (const parts of groups.values()) {
    if (parts.length === 1) {
      merged.push({ ...parts[0], pieceCount: parts[0].pieceCount ?? 1 });
      continue;
    }
    const seen = new Set<string>();
    const paths: LonLat[][] = [];
    for (const part of parts) {
      for (const path of pathsOf(part.geometry)) {
        if (path.length < 2) continue;
        const key = pathKey(path);
        if (seen.has(key)) continue;
        seen.add(key);
        paths.push(path);
      }
    }
    const geometry: LineString | MultiLineString = paths.length <= 1
      ? { type: 'LineString', coordinates: paths[0] || [] }
      : { type: 'MultiLineString', coordinates: paths };
    merged.push({
      geometry,
      properties: parts[0].properties,
      pieceCount: Math.max(1, paths.length),
    });
  }
  return merged.concat(passthrough);
}

function bboxFar(origin: LonLat, paths: LonLat[][], limitMiles: number): boolean {
  let minLng = Infinity;
  let maxLng = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;
  for (const path of paths) {
    for (const [lng, lat] of path) {
      if (lng < minLng) minLng = lng;
      if (lng > maxLng) maxLng = lng;
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
    }
  }
  if (!Number.isFinite(minLng)) return true;
  const pad = limitMiles / 60;
  if (origin[0] < minLng - pad || origin[0] > maxLng + pad || origin[1] < minLat - pad || origin[1] > maxLat + pad) {
    return true;
  }
  return false;
}

function subLabel(name: string, city: string, state: string): string {
  const unnamed = !name || /^unknown/i.test(name) || name === 'NOT AVAILABLE';
  const place = [city, state].filter((part) => part && part !== 'NOT AVAILABLE').join(', ');
  if (unnamed) return place ? `Unnamed substation · ${place}` : 'Unnamed substation';
  return place ? `${name} · ${place}` : name;
}

function asId(value: unknown): string | null {
  if (value == null || value === '') return null;
  return String(value);
}

export function nearestSubstations(origin: LonLat, features: RawFeature[], limit = 3): NearbySub[] {
  const best = new Map<string, NearbySub>();
  features.forEach((feature) => {
    const geometry = feature.geometry;
    if (!geometry || geometry.type !== 'Point') return;
    const [lng, lat] = geometry.coordinates as LonLat;
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) return;
    const miles = milesBetween(origin, [lng, lat]);
    if (miles > SUB_SEARCH_MILES) return;
    const props = feature.properties || {};
    const objectId = asId(props.OBJECTID ?? props.id);
    const key = objectId ?? `${lng.toFixed(4)},${lat.toFixed(4)}`;
    const city = String(props.CITY || props.city || '');
    const state = String(props.STATE || props.state || '');
    const row: NearbySub = {
      name: subLabel(String(props.NAME || props.name || ''), city, state),
      city,
      state,
      miles: Math.round(miles * 10) / 10,
      voltageKv: readKv(props),
      objectId,
      lng,
      lat,
    };
    const prev = best.get(key);
    if (!prev || row.miles < prev.miles) best.set(key, row);
  });
  return [...best.values()].sort((a, b) => a.miles - b.miles).slice(0, limit);
}

export function nearestLines(origin: LonLat, features: RawFeature[], limit = 4): NearbyLine[] {
  const best = new Map<string, NearbyLine>();
  mergeSplitLines(features).forEach((feature, index) => {
    const paths = pathsOf(feature.geometry);
    if (!paths.length || feature.geometry?.type === 'Point') return;
    if (bboxFar(origin, paths, LINE_SEARCH_MILES)) return;
    let miles = Infinity;
    for (const path of paths) {
      const d = milesToPath(origin, path);
      if (d < miles) miles = d;
    }
    if (!Number.isFinite(miles) || miles > LINE_SEARCH_MILES) return;
    const props = feature.properties || {};
    const objectId = asId(props.OBJECTID ?? props.id);
    const key = objectId ?? `line-${index}`;
    const geometry = (feature.geometry?.type === 'LineString' || feature.geometry?.type === 'MultiLineString')
      ? feature.geometry as LineString | MultiLineString
      : null;
    const owner = String(props.OWNER || '');
    const row: NearbyLine = {
      miles: Math.round(miles * 10) / 10,
      voltageKv: readKv(props),
      owner: !owner || owner === 'NOT AVAILABLE' ? '' : owner,
      status: String(props.STATUS || ''),
      objectId,
      pieces: feature.pieceCount ?? 1,
      geometry,
    };
    const prev = best.get(key);
    if (!prev || row.miles < prev.miles || (row.miles === prev.miles && row.pieces > prev.pieces)) best.set(key, row);
  });
  return [...best.values()].sort((a, b) => a.miles - b.miles).slice(0, limit);
}

/** Ranked lines inside the search window, capped so the voltage table stays cheap. */
export function rankLines(origin: LonLat, features: RawFeature[]): NearbyLine[] {
  return nearestLines(origin, features, 80);
}

export interface PlantRow {
  lng: number;
  lat: number;
  name: string;
  capacityMw: number;
  fuel: string;
}

export interface DcRow {
  lng: number;
  lat: number;
  name: string;
  type: string;
  status: string;
  powerDrawMw: number | null;
  profilePower?: string | null;
  profileStatus?: string | null;
  profileSources?: string | null;
  profileNote?: string | null;
}

export function nearestPlants(origin: LonLat, plants: PlantRow[], limit = 3): NearbyPlant[] {
  return plants
    .map((plant) => ({
      name: plant.name || 'Plant',
      miles: Math.round(milesBetween(origin, [plant.lng, plant.lat]) * 10) / 10,
      capacityMw: plant.capacityMw,
      fuel: plant.fuel || 'Other',
    }))
    .sort((a, b) => a.miles - b.miles)
    .slice(0, limit);
}

export function nearestDataCenters(origin: LonLat, rows: DcRow[], limit = 3): NearbyDc[] {
  return rows
    .map((row) => ({
      name: row.name,
      miles: Math.round(milesBetween(origin, [row.lng, row.lat]) * 10) / 10,
      type: row.type,
      status: row.status,
      powerDrawMw: row.powerDrawMw,
      profilePower: row.profilePower ?? null,
      profileStatus: row.profileStatus ?? null,
      profileSources: row.profileSources ?? null,
      profileNote: row.profileNote ?? null,
    }))
    .sort((a, b) => a.miles - b.miles)
    .slice(0, limit);
}

export function pointGeometry(lng: number, lat: number): Point {
  return { type: 'Point', coordinates: [lng, lat] };
}
