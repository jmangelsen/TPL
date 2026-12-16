/**
 * Street names drawn with the building masses. One label per name inside a
 * screen radius, minor roads only near the camera, and a fixed pixel size
 * so a pitched view cannot stack or balloon them.
 */

import { fullyInside, type ScreenBox } from '../map/labelCollision';
import { pointInRing, type LngLat } from '../seating';

export interface StreetRoad {
  name: string;
  line: [number, number][];
  kind?: string;
}

export interface StreetBlock {
  ring: LngLat[];
  heightM: number;
}

export interface StreetView {
  centerLng: number;
  centerLat: number;
  zoom: number;
  pitch: number;
  bearing: number;
  width: number;
  height: number;
}

export interface StreetLabel {
  lng: number;
  lat: number;
  text: string;
  liftM: number;
  sizePx: number;
  opacity: number;
}

const STEP_M = 70;
const NEAR_M = 42;
const OPEN_LIFT_M = 4;
const CLEAR_M = 2;
const LIFT_CAP_M = 28;
const CELL = 0.0012;
const LABEL_PX = 13;
const SAME_NAME_PX = 250;
const CHAR_PX = 0.62;
const MINOR_RANGE_M = 620;
const MAJOR_RANGE_M = 2600;
const FOV = 0.6435011087932844;

/** Secondary is a neighborhood road here (Pace Street). It does not repeat. */
const MAJOR = new Set(['motorway', 'trunk', 'primary']);

export type ScreenProjector = (lng: number, lat: number) => { x: number; y: number } | null;

/** The map's own projection when it has one, so a pitched terrain view matches the glyphs. */
export function projectLabel(
  map: { project?: (lngLat: [number, number]) => { x: number; y: number } },
  lng: number,
  lat: number,
  view: StreetView,
): ScreenPoint | null {
  if (map.project) {
    try {
      const point = map.project([lng, lat]);
      if (point && Number.isFinite(point.x) && Number.isFinite(point.y)) {
        return { x: point.x, y: point.y, persp: 1 };
      }
    } catch { /* use the flat camera */ }
  }
  return groundToScreen(lng, lat, view);
}

function meters(aLng: number, aLat: number, bLng: number, bLat: number): number {
  const lat = ((aLat + bLat) / 2 * Math.PI) / 180;
  const dx = (bLng - aLng) * 111320 * Math.cos(lat);
  const dy = (bLat - aLat) * 110540;
  return Math.hypot(dx, dy);
}

function mercY(lat: number): number {
  const clipped = Math.max(-85.05112878, Math.min(85.05112878, lat));
  const r = (clipped * Math.PI) / 180;
  return 0.5 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / (4 * Math.PI);
}

export interface ScreenPoint {
  x: number;
  y: number;
  persp: number;
}

/**
 * CSS pixel size of the map canvas for label collision.
 * Glyphs are ~13 CSS pixels. If the canvas has no CSS size, `clientWidth` is
 * the drawing buffer (CSS × pixel ratio, 2 on this map, 3 on an iPhone). Boxes
 * left in that space are 2–3× too small and parallel names share a screen row.
 */
export function cssLabelSize(
  clientWidth: number,
  clientHeight: number,
  bufferWidth: number,
  bufferHeight: number,
): { width: number; height: number } {
  if (clientWidth >= 64 && bufferWidth > clientWidth * 1.25) {
    return { width: clientWidth, height: Math.max(64, clientHeight) };
  }
  if (clientWidth >= 64 && bufferWidth > 0 && Math.abs(bufferWidth - clientWidth) <= clientWidth * 0.05) {
    for (const ratio of [2, 3]) {
      const width = clientWidth / ratio;
      const height = clientHeight / ratio;
      if (width >= 280 && width <= 520 && height >= 500 && bufferHeight >= clientHeight * 0.95) {
        return { width, height };
      }
    }
  }
  return {
    width: clientWidth >= 64 ? clientWidth : 1280,
    height: clientHeight >= 64 ? clientHeight : 800,
  };
}

/** Ground point to screen pixels. Pitch compresses the far field toward the horizon. */
export function groundToScreen(lng: number, lat: number, view: StreetView): ScreenPoint | null {
  const scale = 512 * 2 ** view.zoom;
  const dx = ((lng + 180) / 360 - (view.centerLng + 180) / 360) * scale;
  const dy = (mercY(lat) - mercY(view.centerLat)) * scale;
  const rad = (view.bearing * Math.PI) / 180;
  const north = -dy;
  const east = dx;
  const forward = east * Math.sin(rad) + north * Math.cos(rad);
  const right = east * Math.cos(rad) - north * Math.sin(rad);
  const pitch = (Math.max(0, Math.min(85, view.pitch)) * Math.PI) / 180;
  const cameraToCenter = (Math.max(64, view.height) / 2) / Math.tan(FOV / 2);
  const denom = cameraToCenter * Math.cos(pitch) + forward * Math.sin(pitch);
  if (denom <= 12) return null;
  const persp = cameraToCenter / denom;
  return {
    x: view.width / 2 + right * persp,
    y: view.height / 2 - forward * Math.cos(pitch) * persp,
    persp,
  };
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

function roadKey(road: StreetRoad): string {
  const mid = road.line[Math.floor(road.line.length / 2)];
  return `${road.name.trim().toLowerCase()}|${mid[0].toFixed(4)}|${mid[1].toFixed(4)}`;
}

function defaultView(roads: readonly StreetRoad[]): StreetView {
  const point = roads.find((road) => road.line.length)?.line[0] ?? [-105.1015, 40.1672];
  return {
    centerLng: point[0],
    centerLat: point[1],
    zoom: 16,
    pitch: 50,
    bearing: 0,
    width: 1200,
    height: 800,
  };
}

interface Candidate {
  lng: number;
  lat: number;
  text: string;
  liftM: number;
  dist: number;
  major: boolean;
  screen: ScreenPoint;
}

/** One readable label per stretch of open street. Nothing is placed on a footprint. */
export function streetLabelPoints(
  roads: readonly StreetRoad[],
  blocks: readonly StreetBlock[],
  view?: StreetView,
  blocked: readonly ScreenBox[] = [],
  project?: ScreenProjector,
): StreetLabel[] {
  const camera = view ?? defaultView(roads);
  const grid = indexBlocks(blocks);
  const seenRoads = new Set<string>();
  const candidates: Candidate[] = [];
  for (const road of roads) {
    const name = road.name.trim();
    if (!name || road.line.length < 2) continue;
    const key = roadKey(road);
    if (seenRoads.has(key)) continue;
    seenRoads.add(key);
    const major = MAJOR.has(String(road.kind ?? '').toLowerCase());
    const limit = major ? MAJOR_RANGE_M : MINOR_RANGE_M;
    for (const point of samples(road.line, STEP_M)) {
      const dist = meters(camera.centerLng, camera.centerLat, point[0], point[1]);
      if (dist > limit) continue;
      const around = nearby(grid, point[0], point[1]);
      if (around.some((block) => pointInRing(point[0], point[1], block.ring))) continue;
      let screen: ScreenPoint | null = null;
      if (project) {
        const projected = project(point[0], point[1]);
        if (projected && Number.isFinite(projected.x) && Number.isFinite(projected.y)) {
          screen = { x: projected.x, y: projected.y, persp: 1 };
        }
      } else {
        screen = groundToScreen(point[0], point[1], camera);
      }
      if (!screen || screen.persp < (major ? 0.2 : 0.38)) continue;
      let lift = OPEN_LIFT_M;
      for (const block of around) {
        if (!beside(point, block)) continue;
        lift = Math.max(lift, Math.min(LIFT_CAP_M, block.heightM + CLEAR_M));
      }
      candidates.push({ lng: point[0], lat: point[1], text: name, liftM: lift, dist, major, screen });
    }
  }
  candidates.sort((a, b) => a.dist - b.dist);
  const placed: Candidate[] = [];
  const named = new Set<string>();
  const boxOf = (row: Candidate) => {
    // The halo is 4px on every side. Without it, two names 2px apart both
    // stay and read as one stacked band once the outline is drawn.
    const width = Math.max(36, row.text.length * LABEL_PX * CHAR_PX) + 22;
    const height = LABEL_PX + 20;
    return {
      left: row.screen.x - width / 2,
      right: row.screen.x + width / 2,
      top: row.screen.y - height / 2,
      bottom: row.screen.y + height / 2,
    };
  };
  const overlaps = (a: ReturnType<typeof boxOf>, b: ReturnType<typeof boxOf>) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
  for (const row of candidates) {
    if (!row.major && named.has(row.text.toLowerCase())) continue;
    const box = boxOf(row);
    if (!fullyInside(box, camera.width, camera.height, 4)) continue;
    if (blocked.some((other) => overlaps(box, other))) continue;
    const crowded = placed.some((other) => {
      const dx = other.screen.x - row.screen.x;
      const dy = other.screen.y - row.screen.y;
      if (other.text.toLowerCase() === row.text.toLowerCase() && Math.hypot(dx, dy) < SAME_NAME_PX) return true;
      return overlaps(box, boxOf(other));
    });
    if (crowded) continue;
    placed.push(row);
    if (!row.major) named.add(row.text.toLowerCase());
  }
  return placed.map((row) => {
    const limit = row.major ? MAJOR_RANGE_M : MINOR_RANGE_M;
    const fade = 1 - Math.max(0, row.dist - limit * 0.55) / (limit * 0.45);
    return {
      lng: row.lng,
      lat: row.lat,
      text: row.text,
      liftM: row.liftM,
      sizePx: LABEL_PX,
      opacity: Math.round(255 * Math.max(0.35, Math.min(1, fade))),
    };
  });
}
