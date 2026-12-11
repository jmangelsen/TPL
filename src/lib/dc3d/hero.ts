import { longestEdgeYaw, pointInRing, ringCentroid, toLngLat, toLocal } from './geo';
import type { DcBuilding, DcGeometryCampus, MeshInstance } from './types';

const COOLING_MIN_AREA = 1800;
const COOLING_CAP_PER_HALL = 18;
const COOLING_CAP_CAMPUS = 80;

function pushCooling(out: MeshInstance[], building: DcBuilding, campusId: string): void {
  if (building.areaM2 < COOLING_MIN_AREA || building.ring.length < 4) return;
  const origin = ringCentroid(building.ring);
  const yaw = longestEdgeYaw(building.ring);
  const rad = (yaw * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const local = building.ring.map(([lng, lat]) => {
    const [x, y] = toLocal(lng, lat, origin);
    // Rotate into the hall's long axis so the rows follow the roof.
    return [x * cos + y * sin, -x * sin + y * cos] as [number, number];
  });
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const [x, y] of local) {
    minX = Math.min(minX, x); maxX = Math.max(maxX, x);
    minY = Math.min(minY, y); maxY = Math.max(maxY, y);
  }
  const inset = 8;
  if (maxX - minX < 16 || maxY - minY < 10) return;
  const stepX = 9;
  const stepY = 7;
  let placed = 0;
  for (let y = minY + inset; y <= maxY - inset && placed < COOLING_CAP_PER_HALL; y += stepY) {
    for (let x = minX + inset; x <= maxX - inset && placed < COOLING_CAP_PER_HALL; x += stepX) {
      const wx = x * cos - y * sin;
      const wy = x * sin + y * cos;
      const [lng, lat] = toLngLat(wx, wy, origin);
      if (!pointInRing(lng, lat, building.ring)) continue;
      out.push({
        position: [lng, lat, 0],
        scale: [3.4, 1.5, 2.3],
        orientation: [0, yaw, 0],
        kind: 'cooling',
        quality: 'illustrative',
        campusId,
        zOffset: building.heightM,
      });
      placed += 1;
    }
  }
}

function illustrativeGenerators(campus: DcGeometryCampus, out: MeshInstance[]): void {
  const halls = campus.buildings.filter((b) => b.areaM2 >= 800);
  if (!halls.length) return;
  const origin = ringCentroid(halls[0].ring);
  let minY = Infinity;
  let minX = Infinity;
  let maxX = -Infinity;
  for (const b of halls) {
    for (const [lng, lat] of b.ring) {
      const [, y] = toLocal(lng, lat, origin);
      const [x] = toLocal(lng, lat, origin);
      minY = Math.min(minY, y);
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
    }
  }
  const span = Math.max(24, Math.min(maxX - minX, 140));
  const count = 8;
  const y = minY - 18;
  for (let i = 0; i < count; i++) {
    const x = -span / 2 + (span / (count - 1)) * i;
    const [lng, lat] = toLngLat(x, y, origin);
    const inside = halls.some((b) => pointInRing(lng, lat, b.ring));
    if (inside) continue;
    out.push({
      position: [lng, lat, 0],
      scale: [11, 3.2, 3.6],
      orientation: [0, 90, 0],
      kind: 'generator',
      quality: 'illustrative',
      campusId: campus.id,
      zOffset: 0,
    });
  }
}

function transformers(campus: DcGeometryCampus, out: MeshInstance[]): void {
  const sub = campus.substation;
  if (!sub) return;
  const spots: [number, number][] = [];
  if (sub.ring && sub.ring.length >= 4) {
    const c = ringCentroid(sub.ring);
    const offsets: [number, number][] = [[-12, -8], [12, -8], [-12, 10], [12, 10]];
    for (const [dx, dy] of offsets) {
      const [lng, lat] = toLngLat(dx, dy, c);
      if (pointInRing(lng, lat, sub.ring)) spots.push([lng, lat]);
    }
    if (!spots.length) spots.push(c);
  } else {
    const offsets: [number, number][] = [[-8, -6], [8, -6], [-8, 8], [8, 8]];
    for (const [dx, dy] of offsets) spots.push(toLngLat(dx, dy, [sub.lng, sub.lat]));
  }
  for (const [lng, lat] of spots) {
    out.push({
      position: [lng, lat, 0],
      scale: [4.5, 3.2, 4.2],
      orientation: [0, 0, 0],
      kind: 'transformer',
      // The pad is an OSM substation. Individual transformer boxes are a typical yard, not surveyed equipment.
      quality: 'illustrative',
      campusId: campus.id,
      zOffset: 0,
    });
  }
}

export interface HeroLayout {
  cooling: MeshInstance[];
  generators: MeshInstance[];
  transformers: MeshInstance[];
  /** True when any rooftop unit or generator row was invented rather than mapped. */
  illustrative: boolean;
}

/** Rooftop units, generator yards, and transformer boxes. OSM points stay tagged `osm`; the rest are illustrative. */
export function layoutHero(campus: DcGeometryCampus): HeroLayout {
  const cooling: MeshInstance[] = [];
  for (const tower of campus.coolingTowers || []) {
    cooling.push({
      position: [tower.lng, tower.lat, 0],
      scale: [8, 8, 14],
      orientation: [0, 0, 0],
      kind: 'tower',
      quality: 'osm',
      campusId: campus.id,
      zOffset: 0,
    });
  }
  const halls = [...campus.buildings].sort((a, b) => b.areaM2 - a.areaM2);
  for (const building of halls) {
    if (cooling.length >= COOLING_CAP_CAMPUS) break;
    const before = cooling.length;
    pushCooling(cooling, building, campus.id);
    if (cooling.length > COOLING_CAP_CAMPUS) cooling.length = COOLING_CAP_CAMPUS;
    if (cooling.length === before) continue;
  }

  const generators: MeshInstance[] = [];
  for (const g of (campus.generators || []).slice(0, 24)) {
    generators.push({
      position: [g.lng, g.lat, 0],
      scale: [11, 3.2, 3.6],
      orientation: [0, 0, 0],
      kind: 'generator',
      quality: 'osm',
      campusId: campus.id,
      zOffset: 0,
    });
  }
  if (generators.length < 6) illustrativeGenerators(campus, generators);

  const boxes: MeshInstance[] = [];
  transformers(campus, boxes);

  const illustrative = cooling.some((c) => c.quality === 'illustrative')
    || generators.some((g) => g.quality === 'illustrative')
    || boxes.some((t) => t.quality === 'illustrative');
  return { cooling, generators, transformers: boxes, illustrative };
}
