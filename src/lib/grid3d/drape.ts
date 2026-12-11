import type { Map } from 'maplibre-gl';
import {
  PLANT_EXTRUDE_ID,
  PLANT_FOOT_LINE_ID,
  PLANT_FOOT_SOURCE_ID,
  SOLAR_FILL_ID,
  SOLAR_LINE_ID,
  SOLAR_SOURCE_ID,
} from './ids';
import type { DrapePolygon } from './scene';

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

