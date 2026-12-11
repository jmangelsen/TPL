import type { FilterSpecification, Map } from 'maplibre-gl';
import { bufferRing, type LngLat } from '../seating';
import {
  PLANT_EXTRUDE_ID,
  PLANT_FOOT_LINE_ID,
  PLANT_FOOT_SOURCE_ID,
  SOLAR_FILL_ID,
  SOLAR_LINE_ID,
  SOLAR_SOURCE_ID,
} from './ids';
import type { DrapePolygon } from './scene';

/** OpenMapTiles extrusions. Their vertical gradient reads as a black box over a modeled plant. */
const BASEMAP_BUILDINGS = 'tpl-buildings-3d';
const MASK_BUFFER_M = 55;
let maskedRings: LngLat[][] = [];

type FeatureCollection = {
  type: 'FeatureCollection';
  features: {
    type: 'Feature';
    geometry: { type: 'Polygon' | 'MultiPolygon'; coordinates: number[][][] | number[][][][] };
    properties: { gid: string; color: string };
  }[];
};

export function syncDrapedLayers(map: Map, solar: DrapePolygon[], footprints: DrapePolygon[]): void {
  setCollection(map, SOLAR_SOURCE_ID, toCollection(solar));
  setCollection(map, PLANT_FOOT_SOURCE_ID, toCollection(footprints));
  if (!map.getLayer(SOLAR_FILL_ID) && map.getSource(SOLAR_SOURCE_ID)) {
    map.addLayer({
      id: SOLAR_FILL_ID,
      type: 'fill',
      source: SOLAR_SOURCE_ID,
      paint: {
        'fill-color': '#121820',
        'fill-opacity': 0.22,
      },
    });
  }
  if (!map.getLayer(SOLAR_LINE_ID) && map.getSource(SOLAR_SOURCE_ID)) {
    map.addLayer({
      id: SOLAR_LINE_ID,
      type: 'line',
      source: SOLAR_SOURCE_ID,
      paint: {
        'line-color': '#3d4c5e',
        'line-width': 1,
        'line-opacity': 0.7,
      },
    });
  }
  if (!map.getLayer(PLANT_EXTRUDE_ID) && map.getSource(PLANT_FOOT_SOURCE_ID)) {
    map.addLayer({
      id: PLANT_EXTRUDE_ID,
      type: 'fill',
      source: PLANT_FOOT_SOURCE_ID,
      paint: {
        'fill-color': ['get', 'color'],
        'fill-opacity': 0.12,
      },
    });
  }
  if (!map.getLayer(PLANT_FOOT_LINE_ID) && map.getSource(PLANT_FOOT_SOURCE_ID)) {
    map.addLayer({
      id: PLANT_FOOT_LINE_ID,
      type: 'line',
      source: PLANT_FOOT_SOURCE_ID,
      paint: {
        'line-color': ['get', 'color'],
        'line-width': 1.25,
        'line-opacity': 0.85,
      },
    });
  }
}

export function clearDrapedLayers(map: Map): void {
  for (const id of [SOLAR_FILL_ID, SOLAR_LINE_ID, PLANT_EXTRUDE_ID, PLANT_FOOT_LINE_ID]) {
    if (map.getLayer(id)) map.removeLayer(id);
  }
  for (const id of [SOLAR_SOURCE_ID, PLANT_FOOT_SOURCE_ID]) {
    if (map.getSource(id)) map.removeSource(id);
  }
  clearBasemapBuildingMask(map);
}

/**
 * A filter that drops basemap buildings fully inside a modeled plant.
 * Empty input clears the filter so city extrusions come back.
 */
export function basemapBuildingFilter(rings: LngLat[][]): FilterSpecification | null {
  const polygons = rings
    .filter((ring) => ring.length >= 4)
    .slice(0, 48)
    .map((ring) => bufferRing(ring, MASK_BUFFER_M))
    .filter((ring) => ring.length >= 4);
  if (!polygons.length) return null;
  const geometry = polygons.length === 1
    ? { type: 'Polygon' as const, coordinates: [polygons[0]] }
    : { type: 'MultiPolygon' as const, coordinates: polygons.map((ring) => [ring]) };
  return ['!', ['within', geometry]] as FilterSpecification;
}

export function maskBasemapBuildings(map: Map, rings: LngLat[][]): void {
  maskedRings = rings;
  reapplyBasemapBuildingMask(map);
}

/** The building layer is recreated when 3D mode or the style reloads. Put the mask back. */
export function reapplyBasemapBuildingMask(map: Map): void {
  if (!map.getLayer(BASEMAP_BUILDINGS)) return;
  try {
    map.setFilter(BASEMAP_BUILDINGS, basemapBuildingFilter(maskedRings));
  } catch {
    /* style still settling */
  }
}

export function clearBasemapBuildingMask(map: Map): void {
  maskedRings = [];
  reapplyBasemapBuildingMask(map);
}

function setCollection(map: Map, id: string, data: FeatureCollection): void {
  const source = map.getSource(id) as { setData?: (d: FeatureCollection) => void } | undefined;
  if (source?.setData) {
    source.setData(data);
    return;
  }
  if (map.getSource(id)) return;
  map.addSource(id, { type: 'geojson', data: data as GeoJSON.FeatureCollection });
}

function toCollection(rows: DrapePolygon[]): FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: rows.map((row) => ({
      type: 'Feature',
      properties: { gid: row.gid, color: row.color },
      geometry: row.rings.length > 1
        ? { type: 'MultiPolygon', coordinates: row.rings.map((ring) => [ring]) }
        : { type: 'Polygon', coordinates: [row.rings[0] || []] },
    })),
  };
}

