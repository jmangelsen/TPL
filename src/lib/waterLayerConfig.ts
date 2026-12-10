import type { LayerSpecification, SourceSpecification } from 'maplibre-gl';

export const WATER_SOURCES: Record<string, SourceSpecification> = {
  'water-rivers': {
    type: 'geojson',
    data: '/data/water/ne_rivers_na.geojson',
  },
  'water-lakes': {
    type: 'geojson',
    data: '/data/water/ne_lakes_na.geojson',
  },
};

export const WATER_LAYERS: LayerSpecification[] = [
  {
    id: 'water-lakes-fill',
    type: 'fill',
    source: 'water-lakes',
    paint: {
      'fill-color': '#1F3340',
      'fill-opacity': 0.85,
    },
  },
  {
    id: 'water-lakes-outline',
    type: 'line',
    source: 'water-lakes',
    paint: {
      'line-color': '#3A6178',
      'line-width': 0.5,
    },
  },
  {
    id: 'water-rivers',
    type: 'line',
    source: 'water-rivers',
    paint: {
      'line-color': '#3A6178',
      'line-opacity': 0.55,
      'line-width': [
        'interpolate', ['linear'], ['zoom'],
        3, 1,
        6, 1.5,
        9, 2.5,
      ],
    },
  },
];

export const WATER_LAYER_IDS = WATER_LAYERS.map(l => l.id);
