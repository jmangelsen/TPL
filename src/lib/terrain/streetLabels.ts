/**
 * Street names drawn with the building masses. A label is kept only where
 * the road is outside a footprint, and it is lifted clear of a nearby roof
 * so the glyphs are not sliced by the extrusion.
 */

import { pointInRing, type LngLat } from '../seating';

export interface StreetRoad {
  name: string;
  line: [number, number][];
}

export interface StreetBlock {
  ring: LngLat[];
  heightM: number;
}

export interface StreetLabel {
  lng: number;
  lat: number;
  text: string;
  liftM: number;
}

const STEP_M = 55;
const NAME_GAP_M = 380;
const NEAR_M = 42;
const OPEN_LIFT_M = 4;
const CLEAR_M = 2;
const LIFT_CAP_M = 28;
const CELL = 0.0012;

function meters(aLng: number, aLat: number, bLng: number, bLat: number): number {
  const lat = ((aLat + bLat) / 2 * Math.PI) / 180;
  const dx = (bLng - aLng) * 111320 * Math.cos(lat);
  const dy = (bLat - aLat) * 110540;
  return Math.hypot(dx, dy);
}

function samples(line: [number, number][], stepM: number): [number, number][] {
  if (line.length < 2) return [];
  const out: [number, number][] = [line[0]];
  let carry = 0;
  for (let i = 1; i < line.length; i++) {
    const seg = meters(line[i - 1][0], line[i - 1][1], line[i][0], line[i][1]);
    if (seg < 0.5) continue;
    let walked = stepM - carry;
    while (walked <= seg) {
      const t = walked / seg;
      out.push([
        line[i - 1][0] + (line[i][0] - line[i - 1][0]) * t,
        line[i - 1][1] + (line[i][1] - line[i - 1][1]) * t,
      ]);
      walked += stepM;
    }
    carry = seg - (walked - stepM);
  }
  return out;
}

function indexBlocks(blocks: readonly StreetBlock[]): Map<string, StreetBlock[]> {
  const grid = new Map<string, StreetBlock[]>();
  for (const block of blocks) {
    if (block.ring.length < 3) continue;
    let minLng = Infinity;
    let maxLng = -Infinity;
    let minLat = Infinity;
    let maxLat = -Infinity;
    for (const point of block.ring) {
      minLng = Math.min(minLng, point[0]);
      maxLng = Math.max(maxLng, point[0]);
      minLat = Math.min(minLat, point[1]);
      maxLat = Math.max(maxLat, point[1]);
    }
    const x0 = Math.floor(minLng / CELL);
    const x1 = Math.floor(maxLng / CELL);
    const y0 = Math.floor(minLat / CELL);
    const y1 = Math.floor(maxLat / CELL);
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        const key = `${x}:${y}`;
        const list = grid.get(key);
        if (list) list.push(block);
        else grid.set(key, [block]);
      }
    }
  }
  return grid;
}

function nearby(grid: Map<string, StreetBlock[]>, lng: number, lat: number): StreetBlock[] {
  const cx = Math.floor(lng / CELL);
  const cy = Math.floor(lat / CELL);
  const out: StreetBlock[] = [];
  const seen = new Set<StreetBlock>();
  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      const bucket = grid.get(`${cx + dx}:${cy + dy}`);
      if (!bucket) continue;
      for (const block of bucket) {
        if (seen.has(block)) continue;
        seen.add(block);
        out.push(block);
      }
    }
  }
  return out;
}

function beside(point: [number, number], block: StreetBlock): boolean {
  for (const vertex of block.ring) {
    if (meters(point[0], point[1], vertex[0], vertex[1]) <= NEAR_M) return true;
  }
  return false;
}

/** One readable label per stretch of open street. Nothing is placed on a footprint. */
export function streetLabelPoints(roads: readonly StreetRoad[], blocks: readonly StreetBlock[]): StreetLabel[] {
  const grid = indexBlocks(blocks);
  const last = new Map<string, [number, number]>();
  const out: StreetLabel[] = [];
  for (const road of roads) {
    const name = road.name.trim();
    if (!name || road.line.length < 2) continue;
    for (const point of samples(road.line, STEP_M)) {
      const around = nearby(grid, point[0], point[1]);
      if (around.some((block) => pointInRing(point[0], point[1], block.ring))) continue;
      const prev = last.get(name);
      if (prev && meters(prev[0], prev[1], point[0], point[1]) < NAME_GAP_M) continue;
      let lift = OPEN_LIFT_M;
      for (const block of around) {
        if (!beside(point, block)) continue;
        lift = Math.max(lift, Math.min(LIFT_CAP_M, block.heightM + CLEAR_M));
      }
      last.set(name, point);
      out.push({ lng: point[0], lat: point[1], text: name, liftM: lift });
    }
  }
  return out;
}
