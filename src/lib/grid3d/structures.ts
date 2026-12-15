/**
 * Individual structures inside a power-plant polygon.
 * OSM building and man_made footprints are seated on their own small pads.
 * Nothing is invented. A role OSM did not map is not filled in.
 * Coal piles are not drawn. The site polygon itself is never a pad.
 */

import { haversineM, type LngLat } from './geo';
import { parseOsmHeightM } from './towerHeight';
import { pointInRing, squareFootprint } from '../seating';

export type StructureRole = 'stack' | 'cooling' | 'boiler' | 'coal' | 'switch' | 'tank' | 'hall';

export type SiteStructure = {
  id: string;
  plantId: string;
  role: StructureRole;
  ring: LngLat[];
  lng: number;
  lat: number;
  widthM: number;
  depthM: number;
  heightM: number;
  /** Bearing of the long axis, degrees clockwise from north. Model +X follows it. */
  headingDeg: number;
  coolingMethod?: string | null;
  /** Chimney carries real red/white air-marking in its colour tag. */
  painted?: boolean;
};

export type FootprintHit = {
  id: string;
  plantId?: string;
  tags: Record<string, string>;
  ring: LngLat[];
  lng: number;
  lat: number;
};

type PlantSite = {
  id: string;
  tech: string | null;
  centroid: LngLat;
  rings: LngLat[][];
  widthM: number;
  depthM: number;
};

const ROLE_HEIGHT: Record<StructureRole, number> = {
  stack: 155,
  cooling: 120,
  boiler: 36,
  coal: 7,
  switch: 14,
  tank: 14,
  hall: 14,
};

export function roleOf(tags: Record<string, string>): StructureRole | null {
  const man = (tags.man_made || '').toLowerCase();
  const building = (tags.building || '').toLowerCase();
  const power = (tags.power || '').toLowerCase();
  const industrial = (tags.industrial || '').toLowerCase();
  if (power === 'generator' || power === 'plant' || man === 'tower' || man === 'water_well' || man === 'mast') return null;
  if (man.includes('chimney') || man.includes('smokestack')) return 'stack';
  if (man.includes('cooling')) return 'cooling';
  if (power === 'substation' || man.includes('switchgear')) return 'switch';
  if (man.includes('tank') || building === 'tank' || building === 'silo') return 'tank';
  if (industrial.includes('depot') || industrial.includes('coal') || tags.resource === 'coal') return null;
  if (building === 'industrial' || building === 'warehouse' || building === 'yes' || building === 'service' || man === 'works') {
    return 'hall';
  }
  return null;
}

export function structuresForPlant(plant: PlantSite, hits: FootprintHit[]): SiteStructure[] {
  const outer = plant.rings.find((ring) => ring.length >= 4) || plant.rings[0];
  if (!outer || outer.length < 4) return [];
  const inside = hits.filter((hit) => pointInRing(hit.lng, hit.lat, outer));
  const parsed: SiteStructure[] = [];
  for (const hit of inside) {
    const role = roleOf(hit.tags);
    if (!role) continue;
    const metrics = measureRing(hit.ring);
    if (!metrics || metrics.widthM < 4 || metrics.depthM < 4) continue;
    const tagged = parseOsmHeightM(hit.tags.height);
    const promoted = role === 'hall' && Math.max(metrics.widthM, metrics.depthM) >= 28 ? 'boiler' : role;
    parsed.push(makeStructure(plant.id, hit.id, promoted, hit.ring, metrics, tagged, hit.tags));
  }
  return capStructures(parsed).filter((row) => row.role !== 'coal');
}

function capStructures(rows: SiteStructure[]): SiteStructure[] {
  const by = (role: StructureRole, limit: number) => rows
    .filter((row) => row.role === role)
    .sort((a, b) => b.widthM * b.depthM - a.widthM * a.depthM)
    .slice(0, limit);
  return [
    ...by('stack', 6),
    ...by('cooling', 8),
    ...by('boiler', 6),
    ...by('hall', 8),
    ...by('switch', 2),
    ...by('tank', 6),
    ...by('coal', 2),
  ];
}

/** The pad the renderer will grade. Wide OSM rings become the 48 m square. */
export function structurePadRing(row: { lng: number; lat: number; widthM: number; depthM: number; ring: LngLat[] }): LngLat[] {
  const wide = Math.max(row.widthM, row.depthM);
  return wide > 72 ? squareFootprint(row.lng, row.lat, 48) : row.ring;
}

function makeStructure(
  plantId: string,
  id: string,
  role: StructureRole,
  ring: LngLat[],
  metrics: RingMetrics,
  taggedHeight: number | null,
  tags: Record<string, string>,
): SiteStructure {
  const fallback = defaultHeight(role, metrics);
  const height = taggedHeight != null
    ? clamp(taggedHeight, 4, role === 'stack' ? 220 : role === 'cooling' || role === 'boiler' ? 140 : 60)
    : role === 'cooling'
      ? fallback
      : clamp(fallback, ROLE_HEIGHT[role] * 0.35, ROLE_HEIGHT[role] * 1.35);
  return {
    id: `${plantId}-${id}`,
    plantId,
    role,
    ring,
    lng: metrics.lng,
    lat: metrics.lat,
    widthM: metrics.widthM,
    depthM: metrics.depthM,
    heightM: height,
    headingDeg: metrics.headingDeg,
    coolingMethod: tags['cooling:method'] || null,
    painted: stackPainted(tags),
  };
}

function stackPainted(tags: Record<string, string>): boolean {
  const colour = `${tags.colour || tags.color || ''}`.toLowerCase();
  return colour.includes('red') && colour.includes('white');
}

function defaultHeight(role: StructureRole, metrics: RingMetrics): number {
  if (role === 'hall') return Math.max(metrics.widthM, metrics.depthM) >= 40 ? 22 : 12;
  if (role === 'boiler') return 38;
  if (role === 'cooling') {
    const aspect = Math.max(metrics.widthM, metrics.depthM) / Math.max(4, Math.min(metrics.widthM, metrics.depthM));
    return aspect < 1.35 ? 120 : 16;
  }
  return ROLE_HEIGHT[role];
}

function clamp(value: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, value));
}

type RingMetrics = { lng: number; lat: number; widthM: number; depthM: number; headingDeg: number };

export function measureRing(ring: LngLat[]): RingMetrics | null {
  if (ring.length < 3) return null;
  let sx = 0;
  let sy = 0;
  let n = 0;
  for (const [lng, lat] of ring) {
    sx += lng;
    sy += lat;
    n += 1;
  }
  const lng = sx / n;
  const lat = sy / n;
  let best = 0;
  let bestLen = 0;
  for (let i = 1; i < ring.length; i++) {
    const len = haversineM(ring[i - 1], ring[i]);
    if (len <= bestLen) continue;
    bestLen = len;
    const eastM = (ring[i][0] - ring[i - 1][0]) * (111320 * Math.cos((lat * Math.PI) / 180));
    const northM = (ring[i][1] - ring[i - 1][1]) * 110540;
    best = Math.atan2(eastM, northM) * 180 / Math.PI;
  }
  const bearing = (best * Math.PI) / 180;
  const alongE = Math.sin(bearing);
  const alongN = Math.cos(bearing);
  const acrossE = Math.cos(bearing);
  const acrossN = -Math.sin(bearing);
  const mLng = 111320 * Math.cos((lat * Math.PI) / 180);
  let minAlong = Infinity;
  let maxAlong = -Infinity;
  let minAcross = Infinity;
  let maxAcross = -Infinity;
  for (const [pLng, pLat] of ring) {
    const eastM = (pLng - lng) * mLng;
    const northM = (pLat - lat) * 110540;
    const along = eastM * alongE + northM * alongN;
    const across = eastM * acrossE + northM * acrossN;
    minAlong = Math.min(minAlong, along);
    maxAlong = Math.max(maxAlong, along);
    minAcross = Math.min(minAcross, across);
    maxAcross = Math.max(maxAcross, across);
  }
  return {
    lng,
    lat,
    widthM: Math.max(maxAlong - minAlong, 4),
    depthM: Math.max(maxAcross - minAcross, 4),
    headingDeg: best,
  };
}

