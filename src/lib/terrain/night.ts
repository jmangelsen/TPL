import type { GeoJSONSource, Map } from 'maplibre-gl';
import { DC3D_CAMPUSES } from '../../data/dc3d/campuses';
import { nightFactor, type SunPose } from './sun';

const VIIRS_SOURCE = 'tpl-viirs';
const VIIRS_LAYER = 'tpl-viirs';
const STREET_LAYER = 'tpl-streetlights';
const WINDOW_IMAGE = 'tpl-windows';
const BUILDING_LAYER = 'tpl-buildings-3d';
const SUB_LAYER = 'tpl-substation-night';
const CAMPUS_SOURCE = 'tpl-campus-lights';
const CAMPUS_LAYER = 'tpl-campus-lights';

/** Public-domain NASA Black Marble. Level 8 is the native zoom of this WMTS layer. */
export const VIIRS_TILES = [
  'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_Black_Marble/default/GoogleMapsCompatible_Level8/{z}/{y}/{x}.png',
];

function beforeOverlay(map: Map): string | undefined {
  const layers = map.getStyle()?.layers ?? [];
  const hill = layers.findIndex((layer) => layer.id === 'tpl-hillshade');
  if (hill >= 0) {
    for (let i = hill + 1; i < layers.length; i++) {
      if (layers[i].id !== VIIRS_LAYER) return layers[i].id;
    }
  }
  const anchors = ['water-lakes-fill', 'tx-glow-735plus', 'plants-halo', 'context-transmission-glow'];
  for (const id of anchors) if (map.getLayer(id)) return id;
  return undefined;
}

function viirsOpacity(zoom: number, night: number, on: boolean): number {
  if (!on || night < 0.04) return 0;
  const fade = zoom <= 12 ? 1 : zoom >= 14.5 ? 0 : 1 - (zoom - 12) / 2.5;
  return Math.max(0, Math.min(1, night * fade));
}

function ensureWindows(map: Map): void {
  if (map.hasImage(WINDOW_IMAGE)) return;
  const width = 64;
  const height = 32;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.fillStyle = '#100e0c';
  ctx.fillRect(0, 0, width, height);
  const lights = ['#ffd7a1', '#ffb15a', '#fff1d2', '#1a1612', '#e89a55', '#ffe6bf'];
  for (let col = 0; col < 4; col++) {
    ctx.fillStyle = lights[col % lights.length];
    ctx.fillRect(6 + col * 15, 7, 8, 16);
  }
  const image = ctx.getImageData(0, 0, width, height);
  map.addImage(WINDOW_IMAGE, image, { pixelRatio: 2 });
}

function ensureViirs(map: Map): void {
  if (!map.getSource(VIIRS_SOURCE)) {
    map.addSource(VIIRS_SOURCE, {
      type: 'raster',
      tiles: VIIRS_TILES,
      tileSize: 256,
      maxzoom: 8,
      attribution: 'Night lights: NASA Black Marble (VIIRS), public domain',
    });
  }
  if (!map.getLayer(VIIRS_LAYER)) {
    map.addLayer({
      id: VIIRS_LAYER,
      type: 'raster',
      source: VIIRS_SOURCE,
      paint: {
        'raster-opacity': 0,
        'raster-fade-duration': 400,
        'raster-resampling': 'linear',
        'raster-contrast': 0.35,
        'raster-saturation': 0.15,
        'raster-brightness-min': 0,
        'raster-brightness-max': 1,
      },
    }, beforeOverlay(map));
  }
}

function ensureStreets(map: Map): void {
  if (!map.getSource('openmaptiles') || map.getLayer(STREET_LAYER)) return;
  map.addLayer({
    id: STREET_LAYER,
    type: 'line',
    source: 'openmaptiles',
    'source-layer': 'transportation',
    minzoom: 14,
    filter: ['match', ['get', 'class'], ['motorway', 'trunk', 'primary', 'secondary', 'tertiary'], true, false],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': [
        'match', ['get', 'class'],
        ['motorway', 'trunk'], '#fff1d0',
        'primary', '#ffe0a8',
        '#ffb15a',
      ],
      'line-width': ['interpolate', ['linear'], ['zoom'], 14, 1.2, 15, 2.2, 17, 4.5],
      'line-blur': ['interpolate', ['linear'], ['zoom'], 14, 1.4, 16, 3.2],
      'line-opacity': 0,
      'line-opacity-transition': { duration: 450, delay: 0 },
    },
  });
}

function ensureSubstations(map: Map): void {
  if (!map.getSource('tpl-power-tiles') || map.getLayer(SUB_LAYER)) return;
  map.addLayer({
    id: SUB_LAYER,
    type: 'circle',
    source: 'tpl-power-tiles',
    'source-layer': 'substations',
    minzoom: 13,
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 13, 10, 15, 22, 17, 40],
      'circle-color': '#ffe1a8',
      'circle-blur': 1,
      'circle-opacity': 0,
      'circle-opacity-transition': { duration: 450, delay: 0 },
    },
  });
}

function ensureCampuses(map: Map): void {
  const data = {
    type: 'FeatureCollection' as const,
    features: DC3D_CAMPUSES.map((campus) => ({
      type: 'Feature' as const,
      properties: { id: campus.id },
      geometry: { type: 'Point' as const, coordinates: [campus.lon, campus.lat] },
    })),
  };
  const existing = map.getSource(CAMPUS_SOURCE) as GeoJSONSource | undefined;
  if (!existing) map.addSource(CAMPUS_SOURCE, { type: 'geojson', data });
  else existing.setData(data);
  if (map.getLayer(CAMPUS_LAYER)) return;
  map.addLayer({
    id: CAMPUS_LAYER,
    type: 'circle',
    source: CAMPUS_SOURCE,
    minzoom: 13,
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 13, 14, 15, 36, 17, 70],
      'circle-color': '#d5e4ff',
      'circle-blur': 0.85,
      'circle-opacity': 0,
      'circle-opacity-transition': { duration: 450, delay: 0 },
    },
  });
}

function syncWindows(map: Map, night: number, zoom: number): void {
  if (!map.getLayer(BUILDING_LAYER)) return;
  const lit = night > 0.4 && zoom >= 15;
  try {
    if (lit) {
      ensureWindows(map);
      map.setPaintProperty(BUILDING_LAYER, 'fill-extrusion-pattern', WINDOW_IMAGE);
      map.setPaintProperty(BUILDING_LAYER, 'fill-extrusion-vertical-gradient', false);
      map.setPaintProperty(BUILDING_LAYER, 'fill-extrusion-color', [
        'match',
        ['%', ['coalesce', ['to-number', ['get', 'osm_id']], ['to-number', ['id']], 1], 4],
        0, '#1c1814',
        1, '#241c16',
        2, '#16141a',
        '#201a16',
      ]);
      map.setPaintProperty(BUILDING_LAYER, 'fill-extrusion-opacity', 0.94);
    } else {
      map.setPaintProperty(BUILDING_LAYER, 'fill-extrusion-pattern', '');
      map.setPaintProperty(BUILDING_LAYER, 'fill-extrusion-vertical-gradient', true);
      map.setPaintProperty(BUILDING_LAYER, 'fill-extrusion-color', '#3a4656');
      map.setPaintProperty(BUILDING_LAYER, 'fill-extrusion-opacity', 0.72);
    }
  } catch {
    /* pattern paint is optional */
  }
}

/** Draped city lights, and street-level windows, lamps, and security glow. */
export function syncNightLayers(map: Map, pose: SunPose, cityLights: boolean): void {
  const night = nightFactor(pose.altitudeDeg);
  const zoom = map.getZoom();
  ensureViirs(map);
  ensureStreets(map);
  ensureSubstations(map);
  ensureCampuses(map);
  const aerial = viirsOpacity(zoom, night, cityLights);
  if (map.getLayer(VIIRS_LAYER)) map.setPaintProperty(VIIRS_LAYER, 'raster-opacity', aerial);
  const street = !cityLights || zoom < 14.2 ? 0 : Math.max(0, Math.min(0.85, (night - 0.25) / 0.75));
  if (map.getLayer(STREET_LAYER)) map.setPaintProperty(STREET_LAYER, 'line-opacity', street);
  const yard = !cityLights || zoom < 13 ? 0 : Math.max(0, Math.min(0.55, night * 0.7));
  if (map.getLayer(SUB_LAYER)) map.setPaintProperty(SUB_LAYER, 'circle-opacity', yard);
  if (map.getLayer(CAMPUS_LAYER)) map.setPaintProperty(CAMPUS_LAYER, 'circle-opacity', yard * 0.9);
  syncWindows(map, cityLights ? night : 0, zoom);
}

export function clearNightLayers(map: Map): void {
  syncWindows(map, 0, 0);
  for (const id of [VIIRS_LAYER, STREET_LAYER, SUB_LAYER, CAMPUS_LAYER]) {
    if (!map.getLayer(id)) continue;
    const prop = id === VIIRS_LAYER ? 'raster-opacity' : id === STREET_LAYER ? 'line-opacity' : 'circle-opacity';
    try { map.setPaintProperty(id, prop, 0); } catch { /* layer gone */ }
  }
}
