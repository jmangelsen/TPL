/**
 * Longmont pavement, baked once from OSM. Width is the width tag, otherwise
 * lanes × 3.6 m, otherwise the class default. A dual carriageway is two ways,
 * so the gap between them is the median. Sidewalks are footway=sidewalk ways
 * only. Parking lots are amenity=parking polygons.
 *
 * Colors stay cool gray. Yellow and orange belong to voltage.
 */
import type { Layer } from '@deck.gl/core';
import { PathLayer, PolygonLayer } from '@deck.gl/layers';
import { ribbonWidthScale } from '../terrain/cityStyle';
import { sampleSeatingTerrain } from '../terrain/drawnElevation';
import { drapeElevations, median, solidPolygonRings } from '../terrain/surfaceHeights';

/**
 * Day fill is the asphalt gray (#7a8490) pulled toward the night asphalt so it
 * stays cool gray and separates from the pale draped ground. The casing is the
 * same polygon's stroke, darker than the fill. Yellow and orange stay off roads.
 */
export const PAVEMENT_DAY: [number, number, number, number] = [78, 86, 96, 255];
export const PAVEMENT_NIGHT: [number, number, number, number] = [46, 50, 56, 255];
export const CURB_DAY: [number, number, number, number] = [42, 48, 56, 255];
export const CURB_NIGHT: [number, number, number, number] = [24, 28, 34, 255];
export const WALK_DAY: [number, number, number, number] = [186, 180, 170, 235];
export const WALK_NIGHT: [number, number, number, number] = [92, 88, 82, 210];
export const LOT_DAY: [number, number, number, number] = [132, 138, 144, 230];
export const LOT_NIGHT: [number, number, number, number] = [54, 58, 64, 220];
export const PAINT_DAY: [number, number, number, number] = [214, 220, 226, 230];

/** Just clear of the mesh. Depth offset, not extra height, separates paint from pavement. */
const SURFACE_LIFT_M = 0.3;
const PAINT_LIFT_M = 0.08;
const PAINT_ZOOM = 16;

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
let layerCache: { key: string; base: Layer[]; paint: Layer } | null = null;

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

/** How far a known sample may hold the pavement so a short nodata hole does not open a gap. */
const PAVEMENT_HOLD_M = 160;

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
  const pavement: Ring[] = [];
  for (const flat of pack.ground) {
    pavement.push(...seatFlat(flat, map, false, 3, PAVEMENT_HOLD_M));
  }
  if (pavement.length < pack.ground.length * 0.4) return null;
  for (const flat of pack.deck) {
    pavement.push(...seatFlat(flat, map, true, 3, PAVEMENT_HOLD_M));
  }
  const walk: Ring[] = [];
  for (const flat of pack.walk) walk.push(...seatFlat(flat, map, false));
  const lot: Ring[] = [];
  for (const flat of pack.lot) lot.push(...seatFlat(flat, map, false));
  const paint: Ring[] = [];
  for (const flat of pack.paint) {
    for (const ring of seatFlat(flat, map, false, 2)) {
      paint.push(ring.map((p) => [p[0], p[1], p[2] + PAINT_LIFT_M]));
    }
  }
  return { pavement, walk, lot, paint };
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
    material: false,
    getPolygonOffset: () => offset,
    getPolygon: (ring) => ring,
    getFillColor: color,
  });
}

function pavementLayer(
  data: Ring[],
  fill: [number, number, number, number],
  casing: [number, number, number, number],
): PolygonLayer<Ring> {
  return new PolygonLayer<Ring>({
    id: 'tpl-lm-pavement',
    data,
    filled: true,
    stroked: true,
    extruded: false,
    pickable: false,
    material: false,
    lineWidthUnits: 'pixels',
    lineWidthMinPixels: 1,
    getLineWidth: 1.5,
    getPolygonOffset: () => [-2, -4],
    getPolygon: (ring) => ring,
    getFillColor: fill,
    getLineColor: casing,
  });
}

function buildLayers(seated: Seated, night: boolean): Layer[] {
  const walk = night ? WALK_NIGHT : WALK_DAY;
  const lot = night ? LOT_NIGHT : LOT_DAY;
  const casing = night ? CURB_NIGHT : CURB_DAY;
  const pave = night ? PAVEMENT_NIGHT : PAVEMENT_DAY;
  return [
    polygonLayer('tpl-lm-lot', seated.lot, lot, [-1, -1]),
    polygonLayer('tpl-lm-walk', seated.walk, walk, [-1, -2]),
    pavementLayer(seated.pavement, pave, casing),
  ];
}

function buildPaint(seated: Seated): Layer {
  return new PathLayer<Ring>({
    id: 'tpl-lm-paint',
    data: seated.paint,
    pickable: false,
    widthUnits: 'meters',
    widthScale: ribbonWidthScale(40.17),
    widthMinPixels: 0,
    widthMaxPixels: 1.4,
    getPolygonOffset: () => [-4, -4],
    getPath: (ring) => ring,
    getWidth: 0.16,
    getColor: PAINT_DAY,
  });
}

/**
 * Pavement layers for a camera inside Longmont. Null when the camera is outside
 * the baked bbox (the caller keeps the ordinary ribbons). Pending means the
 * pack or the DEM is not ready yet: keep the stock streets, do not build ribbons.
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
    layerCache = { key, base: buildLayers(seatedCache.seated, dark), paint: buildPaint(seatedCache.seated) };
  }
  const layers = zoom >= PAINT_ZOOM ? [...layerCache.base, layerCache.paint] : layerCache.base;
  return { layers, pending: false };
}
