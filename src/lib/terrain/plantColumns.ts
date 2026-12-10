import { ColumnLayer } from '@deck.gl/layers';
import type { MapboxOverlay } from '@deck.gl/mapbox';
import type { Feature, FeatureCollection, Point } from 'geojson';
import { PLANT_TECH_COLORS } from '../gridTheme';

export const COLUMN_LAYER_ID = 'tpl-plant-columns';

/** sqrt cap matches the 2D circles: above 2,500 MW the column stops growing. */
const CAP_SQRT = Math.sqrt(2500);

export type ColumnDatum = {
  /** [lng, lat, terrain meters]. The z is filled once terrain tiles are in. */
  position: [number, number, number];
  mw: number;
  tech: string;
  props: Record<string, unknown>;
};

const TECH_COLOR: Record<string, [number, number, number, number]> = {};
for (const [tech, hex] of Object.entries(PLANT_TECH_COLORS)) {
  TECH_COLOR[tech] = hexRgba(hex);
}

function hexRgba(hex: string): [number, number, number, number] {
  const h = hex.replace('#', '');
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  // Pull toward white so the unlit face stays readable on the dark basemap.
  const lift = (c: number) => Math.round(c + (255 - c) * 0.24);
  return [lift(r), lift(g), lift(b), 235];
}

/** Same gates as the flat circles: 100 MW below z5, 20 MW below z7, then everything. */
export function minPlantMw(zoom: number): number {
  if (zoom < 5) return 100;
  if (zoom < 7) return 20;
  return 0;
}

/** Screen pixels of column height before the zoom scale. 8 at 0 MW, 48 at 2,500 MW. */
export function columnHeightPx(mw: number): number {
  const s = Math.min(Math.sqrt(Math.max(0, mw)), CAP_SQRT) / CAP_SQRT;
  return 8 + s * 40;
}

/**
 * Meters per height-unit. A constant pixel size makes columns hundreds of kilometres
 * tall once the camera pitches across the whole country, so the target shrinks as
 * the view zooms out and the lines stay readable.
 */
export function columnElevationScale(zoom: number, lat = 39): number {
  const targetPx = zoom >= 8 ? 36 : zoom >= 6.5 ? 22 : zoom >= 5 ? 14 : 9;
  return metersPerPixel(zoom, lat) * (targetPx / 48);
}

export function metersPerPixel(zoom: number, lat = 39): number {
  return (156543.03392 * Math.cos((lat * Math.PI) / 180)) / 2 ** zoom;
}

export type LngLatBounds = { west: number; south: number; east: number; north: number };

/** Keep columns inside the view (plus a margin) so off-screen plants are not counted as missing terrain. */
export function columnData(
  plants: FeatureCollection<Point> | null | undefined,
  techOn: Record<string, boolean> | null,
  zoom: number,
  bounds?: LngLatBounds | null,
): ColumnDatum[] {
  if (!plants?.features?.length) return [];
  const minMw = minPlantMw(zoom);
  const out: ColumnDatum[] = [];
  for (const feature of plants.features) {
    const props = (feature.properties || {}) as Record<string, unknown>;
    const mw = Number(props.capacityMW) || 0;
    if (mw < minMw) continue;
    const tech = String(props.plantType || 'Other');
    if (techOn && techOn[tech] === false) continue;
    const coords = feature.geometry?.coordinates;
    if (!coords || coords.length < 2) continue;
    const lng = coords[0];
    const lat = coords[1];
    if (bounds && (lng < bounds.west || lng > bounds.east || lat < bounds.south || lat > bounds.north)) continue;
    out.push({
      position: [lng, lat, 0],
      mw,
      tech,
      props,
    });
  }
  return out;
}

export function plantColumnLayer(data: ColumnDatum[], elevationScale: number, seatVersion: number) {
  return new ColumnLayer<ColumnDatum>({
    id: COLUMN_LAYER_ID,
    data,
    diskResolution: 12,
    radius: 6,
    radiusUnits: 'pixels',
    extruded: true,
    filled: true,
    stroked: false,
    pickable: true,
    autoHighlight: true,
    highlightColor: [255, 255, 255, 90],
    opacity: 0.96,
    elevationScale,
    material: {
      ambient: 0.8,
      diffuse: 0.45,
      shininess: 10,
      specularColor: [190, 205, 220],
    },
    getPosition: (d) => d.position,
    getElevation: (d) => columnHeightPx(d.mw),
    getFillColor: (d) => TECH_COLOR[d.tech] || TECH_COLOR.Other,
    updateTriggers: {
      getPosition: seatVersion,
      getElevation: 1,
      getFillColor: 1,
    },
  });
}

/** Sit each column on the terrain mesh. Returns how many samples missed (tiles not in yet). */
export function seatColumns(map: { queryTerrainElevation: (lngLat: [number, number]) => number | null }, data: ColumnDatum[]): number {
  let missed = 0;
  for (const row of data) {
    const z = map.queryTerrainElevation([row.position[0], row.position[1]]);
    if (z == null || !Number.isFinite(z)) {
      missed += 1;
      continue;
    }
    row.position[2] = z;
  }
  return missed;
}

export function columnFeature(row: ColumnDatum): Feature<Point> {
  return {
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [row.position[0], row.position[1]] },
    properties: row.props,
  };
}

export function pickPlantColumn(overlay: MapboxOverlay | null, x: number, y: number): ColumnDatum | null {
  if (!overlay) return null;
  try {
    const info = overlay.pickObject({ x, y, radius: 8, layerIds: [COLUMN_LAYER_ID] });
    return (info?.object as ColumnDatum | undefined) ?? null;
  } catch {
    return null;
  }
}
