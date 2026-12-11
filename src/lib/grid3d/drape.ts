import type { Map } from 'maplibre-gl';
import {
  PLANT_EXTRUDE_ID,
  PLANT_FOOT_LINE_ID,
  PLANT_FOOT_SOURCE_ID,
  SOLAR_FILL_ID,
  SOLAR_LINE_ID,
  SOLAR_PATTERN_ID,
  SOLAR_SOURCE_ID,
} from './ids';
import type { DrapePolygon } from './scene';
import { plantHex } from './styleAdapter';

type FeatureCollection = {
  type: 'FeatureCollection';
  features: {
    type: 'Feature';
    geometry: { type: 'Polygon' | 'MultiPolygon'; coordinates: number[][][] | number[][][][] };
    properties: { gid: string; color: string };
  }[];
};

export function syncDrapedLayers(map: Map, solar: DrapePolygon[], footprints: DrapePolygon[]): void {
  ensureSolarPattern(map);
  setCollection(map, SOLAR_SOURCE_ID, toCollection(solar));
  setCollection(map, PLANT_FOOT_SOURCE_ID, toCollection(footprints));
  if (!map.getLayer(SOLAR_FILL_ID) && map.getSource(SOLAR_SOURCE_ID)) {
    map.addLayer({
      id: SOLAR_FILL_ID,
      type: 'fill',
      source: SOLAR_SOURCE_ID,
      paint: {
        'fill-pattern': SOLAR_PATTERN_ID,
        'fill-opacity': 0.92,
      },
    });
  }
  if (!map.getLayer(SOLAR_LINE_ID) && map.getSource(SOLAR_SOURCE_ID)) {
    map.addLayer({
      id: SOLAR_LINE_ID,
      type: 'line',
      source: SOLAR_SOURCE_ID,
      paint: {
        'line-color': plantHex('Solar'),
        'line-width': 1.2,
        'line-opacity': 0.85,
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

function ensureSolarPattern(map: Map): void {
  if (map.hasImage(SOLAR_PATTERN_ID)) return;
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.fillStyle = '#16315c';
  ctx.fillRect(0, 0, 64, 64);
  ctx.strokeStyle = '#8fb4e8';
  ctx.lineWidth = 1;
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) {
      ctx.fillStyle = (i + j) % 2 === 0 ? '#1d4e86' : '#173e6c';
      ctx.fillRect(i * 16 + 1, j * 16 + 1, 14, 14);
      ctx.strokeRect(i * 16 + 1, j * 16 + 1, 14, 14);
    }
  }
  const image = ctx.getImageData(0, 0, 64, 64);
  map.addImage(SOLAR_PATTERN_ID, image, { pixelRatio: 2 });
}
