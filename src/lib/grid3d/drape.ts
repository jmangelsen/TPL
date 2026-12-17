import type { FilterSpecification, Map } from 'maplibre-gl';
import { bufferRing, type LngLat } from '../seating';
import {
  PLANT_EXTRUDE_ID,
  PLANT_FOOT_LINE_ID,
  PLANT_FOOT_SOURCE_ID,
  SOLAR_FILL_ID,
  SOLAR_LABEL_ID,
  SOLAR_LABEL_SOURCE_ID,
  SOLAR_LINE_ID,
  SOLAR_SOURCE_ID,
} from './ids';
import type { DrapePolygon } from './scene';

/** OpenMapTiles extrusions. Their vertical gradient reads as a black box over a modeled plant. */
const BASEMAP_BUILDINGS = 'tpl-buildings-3d';
const MASK_BUFFER_M = 55;
let maskedRings: LngLat[][] = [];
const poiFilters = new globalThis.Map<string, FilterSpecification | null>();

function labelCollection(rows: DrapePolygon[]): FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: rows.flatMap((row) => {
      if (!row.name || !row.label) return [];
      return [{
        type: 'Feature' as const,
        properties: { gid: row.gid, color: row.color, name: row.name },
        geometry: { type: 'Point' as const, coordinates: row.label },
      }];
    }),
  };
}

function symbolFont(map: Map): string[] {
  for (const layer of map.getStyle()?.layers ?? []) {
    const family = (layer as { layout?: { 'text-font'?: string[] } }).layout?.['text-font'];
    if (layer.type === 'symbol' && Array.isArray(family) && family.length) return family;
  }
  return ['Noto Sans Regular'];
}

function isPoiLabel(layer: { id: string; type?: string; 'source-layer'?: string }): boolean {
  if (layer.type !== 'symbol') return false;
  return layer['source-layer'] === 'poi' || /poi|landuse_overlay|place_other/.test(layer.id);
}

/** Hide the basemap name that sits in the middle of the panels. Our label is above the array. */
function maskLabelsInsideSolar(map: Map, rings: LngLat[][]): void {
  const polys = rings.filter((ring) => ring.length >= 4);
  const mask = !polys.length ? null
    : polys.length === 1
      ? { type: 'Polygon' as const, coordinates: [polys[0]] }
      : { type: 'MultiPolygon' as const, coordinates: polys.map((ring) => [ring]) };
  for (const layer of map.getStyle()?.layers ?? []) {
    const row = layer as { id: string; type?: string; 'source-layer'?: string };
    if (!isPoiLabel(row) || row.id === SOLAR_LABEL_ID) continue;
    if (!poiFilters.has(row.id)) {
      try { poiFilters.set(row.id, (map.getFilter(row.id) as FilterSpecification | null) ?? null); }
      catch { poiFilters.set(row.id, null); }
    }
    const base = poiFilters.get(row.id) ?? null;
    if (!mask) {
      try { map.setFilter(row.id, base as FilterSpecification); } catch { /* style settling */ }
      continue;
    }
    const hide = ['!', ['within', mask]] as FilterSpecification;
    const next = base ? ['all', base, hide] as FilterSpecification : hide;
    try { map.setFilter(row.id, next); } catch { /* this symbol layer has no filter slot */ }
  }
}

type FeatureCollection = {
  type: 'FeatureCollection';
  features: {
    type: 'Feature';
    geometry: {
      type: 'Polygon' | 'MultiPolygon' | 'Point';
      coordinates: number[] | number[][][] | number[][][][];
    };
    properties: { gid: string; color: string; name?: string };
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
        'fill-color': '#0c1218',
        'fill-opacity': 0.08,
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
  setCollection(map, SOLAR_LABEL_SOURCE_ID, labelCollection(solar));
  if (!map.getLayer(SOLAR_LABEL_ID) && map.getSource(SOLAR_LABEL_SOURCE_ID)) {
    map.addLayer({
      id: SOLAR_LABEL_ID,
      type: 'symbol',
      source: SOLAR_LABEL_SOURCE_ID,
      layout: {
        'text-field': ['get', 'name'],
        'text-font': symbolFont(map),
        'text-size': 12,
        'text-anchor': 'bottom',
        'text-offset': [0, -0.15],
        'text-max-width': 16,
        'text-padding': 8,
        'text-optional': true,
        'text-allow-overlap': false,
        'text-ignore-placement': false,
        'symbol-avoid-edges': true,
        'text-pitch-alignment': 'viewport',
        'text-keep-upright': true,
      },
      paint: {
        'text-color': '#f4f7fb',
        'text-halo-color': '#0b1016',
        'text-halo-width': 2.4,
      },
    });
  }
  maskLabelsInsideSolar(map, solar.flatMap((row) => row.rings));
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
  for (const id of [SOLAR_FILL_ID, SOLAR_LINE_ID, SOLAR_LABEL_ID, PLANT_EXTRUDE_ID, PLANT_FOOT_LINE_ID]) {
    if (map.getLayer(id)) map.removeLayer(id);
  }
  for (const id of [SOLAR_SOURCE_ID, SOLAR_LABEL_SOURCE_ID, PLANT_FOOT_SOURCE_ID]) {
    if (map.getSource(id)) map.removeSource(id);
  }
  maskLabelsInsideSolar(map, []);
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

