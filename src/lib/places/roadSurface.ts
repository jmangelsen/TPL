/**
 * Longmont parking lots, baked once from OSM. The driving surface is the
 * class-width ribbon in the city scene, not these polygons: the bake buffered
 * each way on its own width tag, so arterials varied from a few meters to
 * nearly 40 and the corners spiked. Lots stay, because they are not centerlines.
 *
 * Colors stay cool gray. Yellow and orange belong to voltage.
 */
import type { Layer } from '@deck.gl/core';
import { PolygonLayer } from '@deck.gl/layers';
import { STREET_MIN_ZOOM, nightRoadRgb } from '../terrain/cityStyle';
import { sampleSeatingTerrain } from '../terrain/drawnElevation';
import { drapeElevations, median, solidPolygonRings } from '../terrain/surfaceHeights';

/**
 * Day fill is the cool analysis gray. Night fill is the lit asphalt the ribbons
 * draw (warm-neutral, not the crushed [46,50,56] that never reached the screen).
 * Yellow and orange stay off roads.
 */
export const PAVEMENT_DAY: [number, number, number, number] = [78, 86, 96, 255];
export const PAVEMENT_NIGHT: [number, number, number, number] = [...nightRoadRgb('primary'), 255];
export const CURB_DAY: [number, number, number, number] = [42, 48, 56, 255];
export const CURB_NIGHT: [number, number, number, number] = [24, 28, 34, 255];
export const WALK_DAY: [number, number, number, number] = [186, 180, 170, 235];
export const WALK_NIGHT: [number, number, number, number] = [92, 88, 82, 210];
export const LOT_DAY: [number, number, number, number] = [132, 138, 144, 230];
export const LOT_NIGHT: [number, number, number, number] = [54, 58, 64, 220];
export const PAINT_DAY: [number, number, number, number] = [214, 220, 226, 230];

/** Just clear of the mesh. Depth offset, not extra height, separates paint from pavement. */
const SURFACE_LIFT_M = 0.3;

export interface RoadPack {
  ground: number[][];
  deck: number[][];
  walk: number[][];
  lot: number[][];
  paint: number[][];
}

const GROUPS = ['ground', 'deck', 'walk', 'lot', 'paint'] as const;

export function decodeRoadPack(buffer: ArrayBuffer): RoadPack {
  const view = new DataView(buffer);
  const magic = String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3));
  if (magic !== 'LMR1') throw new Error('bad road pack');
  let offset = 4;
  const out = {} as RoadPack;
  for (const name of GROUPS) {
    const count = view.getUint32(offset, true);
    offset += 4;
    const rings: number[][] = [];
    for (let ring = 0; ring < count; ring++) {
      const n = view.getUint16(offset, true);
      offset += 2;
      let lng = view.getInt32(offset, true);
      offset += 4;
      let lat = view.getInt32(offset, true);
      offset += 4;
      const flat = [lng / 1e5, lat / 1e5];
      for (let i = 1; i < n; i++) {
        lng += view.getInt16(offset, true);
        offset += 2;
        lat += view.getInt16(offset, true);
        offset += 2;
        flat.push(lng / 1e5, lat / 1e5);
      }
      rings.push(flat);
    }
    out[name] = rings;
  }
  return out;
}

export function centerInLongmont(lng: number, lat: number): boolean {
  return lng >= -105.2 && lng <= -105.0 && lat >= 40.12 && lat <= 40.22;
}

type Ring = [number, number, number][];

interface Seated {
  pavement: Ring[];
  walk: Ring[];
  lot: Ring[];
  paint: Ring[];
}

let pack: RoadPack | null = null;
let loading = false;
let onReady: (() => void) | null = null;
let seatedCache: { exKey: string; seated: Seated } | null = null;
let layerCache: { key: string; base: Layer[] } | null = null;

export function whenRoadSurfaceReady(fn: () => void): void {
  onReady = fn;
  if (pack) fn();
}

function ensurePack(): void {
  if (pack || loading || typeof fetch !== 'function') return;
  loading = true;
  fetch('/data/places/longmont-roads.bin')
    .then((response) => (response.ok ? response.arrayBuffer() : null))
    .then((buffer) => {
      pack = buffer ? decodeRoadPack(buffer) : null;
      if (pack) onReady?.();
    })
    .catch(() => { pack = null; });
}

type TerrainMap = {
  getTerrain?: () => { exaggeration?: number } | null;
};

function exaggerationOf(map: TerrainMap): number {
  const ex = map.getTerrain?.()?.exaggeration;
  return ex != null && ex > 0.05 ? ex : 1;
}

function demReady(map: TerrainMap): boolean {
  if (!pack) return false;
  let hits = 0;
  const probe = pack.ground.slice(0, 8);
  for (const flat of probe) {
    const z = sampleSeatingTerrain(map as never, flat[0], flat[1]);
    if (z != null && z !== 0) hits += 1;
  }
  return hits >= 3;
}

function seatFlat(flat: number[], map: TerrainMap, deck: boolean, minCount = 3, holdM = 40): Ring[] {
  const n = flat.length / 2;
  if (n < 2) return [];
  const points: { lng: number; lat: number }[] = [];
  const samples: (number | null)[] = [];
  let known = 0;
  for (let i = 0; i < n; i++) {
    const lng = flat[i * 2];
    const lat = flat[i * 2 + 1];
    points.push({ lng, lat });
    const z = sampleSeatingTerrain(map as never, lng, lat);
    const sample = z != null && z !== 0 ? z : null;
    samples.push(sample);
    if (sample != null) known += 1;
  }
  if (known < Math.max(2, Math.ceil(n * 0.34))) return [];
  const draped = drapeElevations(points, samples, { maxHoldM: holdM });
  const present = draped.filter((z): z is number => z != null);
  if (present.length < 3 && n >= 3 && minCount >= 3) return [];
  let height = draped;
  if (deck && present.length) {
    const lo = Math.min(...present);
    const hi = Math.max(...present);
    if (hi - lo < 2) {
      const flatZ = median(present);
      if (flatZ != null) height = draped.map(() => flatZ);
    }
  }
  return solidPolygonRings(points.map((point, index) => ({
    lng: point.lng,
    lat: point.lat,
    z: height[index],
  })), minCount).map((run) => run.map((point) => [point.lng, point.lat, point.z + SURFACE_LIFT_M]));
}

function seatAll(map: TerrainMap): Seated | null {
  if (!pack) return null;
  const lot: Ring[] = [];
  for (const flat of pack.lot) lot.push(...seatFlat(flat, map, false));
  if (lot.length < Math.min(8, pack.lot.length)) return null;
  return { pavement: [], walk: [], lot, paint: [] };
}

function polygonLayer(
  id: string,
  data: Ring[],
  color: [number, number, number, number],
  offset: [number, number],
): PolygonLayer<Ring> {
  return new PolygonLayer<Ring>({
    id,
    data,
    filled: true,
    stroked: false,
    extruded: false,
    pickable: false,
    // `material: false` still lights the polygon, and a constant getFillColor
    // is not uploaded again when the seated rings are cached. Unlit plus a
    // trigger is what makes the night fill the color on screen.
    material: { unlit: true } as unknown as { ambient?: number },
    updateTriggers: { getFillColor: color },
    parameters: { depthCompare: 'less-equal', depthWriteEnabled: false },
    getPolygonOffset: () => offset,
    getPolygon: (ring) => ring,
    getFillColor: color,
  });
}

function buildLayers(seated: Seated, night: boolean): Layer[] {
  const lot = night ? LOT_NIGHT : LOT_DAY;
  return [polygonLayer('tpl-lm-lot', seated.lot, lot, [-1, -1])];
}

/**
 * Lot layers for a camera inside Longmont. Null is not used: an empty list
 * means the lots are not ready or the zoom is still regional, where an opaque
 * pad would cover the city-lights drape. The driving surface is the ribbon.
 */
export function longmontPavementLayers(
  map: TerrainMap,
  night: number,
  zoom: number,
): { layers: Layer[]; pending: boolean } | null {
  if (!pack) {
    ensurePack();
    return { layers: [], pending: true };
  }
  const exKey = exaggerationOf(map).toFixed(2);
  const key = `${exKey}|${night >= 0.35 ? 1 : 0}`;
  if (!layerCache || layerCache.key !== key) {
    if (!seatedCache || seatedCache.exKey !== exKey) {
      if (!demReady(map)) return { layers: layerCache?.base ?? [], pending: true };
      const seated = seatAll(map);
      if (!seated) return { layers: [], pending: true };
      seatedCache = { exKey, seated };
    }
    const dark = night >= 0.35;
    layerCache = { key, base: buildLayers(seatedCache.seated, dark) };
  }
  if (zoom < STREET_MIN_ZOOM) return { layers: [], pending: false };
  return { layers: layerCache.base, pending: false };
}
