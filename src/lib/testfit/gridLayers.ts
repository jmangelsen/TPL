/**
 * Draws the same basemap layers as the public infrastructure map.
 * Styles and source definitions are imported from the shared modules.
 * Layer assembly lives here so the public map files stay untouched.
 */
import type { FeatureCollection } from 'geojson';
import type { LayerSpecification, Map as MaplibreMap, SourceSpecification } from 'maplibre-gl';
import { DC_DIAMOND_ID, ensureDiamondImage } from '../basemap';
import { PLANT_COLOR_EXPR, plantRadius, TX_BAND_DEFS } from '../gridTheme';
import type { MapData } from '../mapData';
import { WATER_LAYERS, WATER_SOURCES } from '../waterLayerConfig';

const BUBBLE_SCALE = 0.65;
const DC_BASE_RADIUS: any = [
  'interpolate', ['linear'], ['sqrt', ['coalesce', ['get', 'powerDrawMW'], 50]],
  0, 3,
  50, 5,
  100, 7,
  300, 10,
  1000, 14,
];

function moveToTop(map: MaplibreMap, ids: string[]) {
  ids.forEach((id) => {
    if (map.getLayer(id)) map.moveLayer(id);
  });
}

export function addPublicGridLayers(map: MaplibreMap, data: MapData) {
  if (data.dataCenters && !map.getSource('data-centers')) {
    map.addSource('data-centers', { type: 'geojson', data: data.dataCenters });
  }

  if (!map.getSource('tpl-power-tiles')) {
    map.addSource('tpl-power-tiles', {
      type: 'vector',
      tiles: [`${window.location.origin}/tiles/power/{z}/{x}/{y}.pbf`],
      minzoom: 0,
      maxzoom: 9,
      attribution: 'Grid data: HIFLD (U.S. DHS)',
    } as SourceSpecification);
  }

  Object.entries(WATER_SOURCES).forEach(([id, source]) => {
    if (!map.getSource(id)) map.addSource(id, source);
  });

  WATER_LAYERS.forEach((layer) => {
    if (!map.getLayer(layer.id)) map.addLayer(layer as LayerSpecification);
  });
  if (map.getSource('water-rivers') && !map.getLayer('water-rivers-hit')) {
    map.addLayer({
      id: 'water-rivers-hit',
      type: 'line',
      source: 'water-rivers',
      paint: { 'line-color': '#000', 'line-opacity': 0, 'line-width': 10 },
    });
  }

  if (map.getSource('tpl-power-tiles')) {
    if (!map.getLayer('plants-halo')) {
      map.addLayer({
        id: 'plants-halo',
        type: 'circle',
        source: 'tpl-power-tiles',
        'source-layer': 'plants',
        minzoom: 2,
        paint: {
          'circle-radius': plantRadius(4),
          'circle-color': PLANT_COLOR_EXPR,
          'circle-opacity': 0.3,
          'circle-blur': 1,
        },
      } as LayerSpecification);
    }
    if (!map.getLayer('plants-fill')) {
      map.addLayer({
        id: 'plants-fill',
        type: 'circle',
        source: 'tpl-power-tiles',
        'source-layer': 'plants',
        minzoom: 2,
        paint: {
          'circle-radius': plantRadius(0),
          'circle-color': PLANT_COLOR_EXPR,
          'circle-opacity': ['interpolate', ['linear'], ['zoom'], 3, 0.72, 7, 0.9],
          'circle-stroke-width': 0.5,
          'circle-stroke-color': 'rgba(255,255,255,0.35)',
        },
      } as LayerSpecification);
    }
    if (!map.getLayer('plants-labels')) {
      map.addLayer({
        id: 'plants-labels',
        type: 'symbol',
        source: 'tpl-power-tiles',
        'source-layer': 'plants',
        minzoom: 8,
        layout: {
          'text-field': [
            'case',
            ['>', ['to-number', ['coalesce', ['get', 'capacityMW'], 0]], 0],
            ['concat', ['coalesce', ['get', 'name'], ['get', 'Plant_Name'], ''], '\n', ['to-string', ['round', ['to-number', ['get', 'capacityMW']]]], ' MW'],
            ['coalesce', ['get', 'name'], ['get', 'Plant_Name'], ''],
          ],
          'text-font': ['Noto Sans Regular'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 8, 10, 11, 13],
          'text-variable-anchor': ['top', 'bottom', 'left', 'right'],
          'text-radial-offset': 0.85,
          'text-justify': 'auto',
          'text-max-width': 10,
          'text-padding': 6,
          'symbol-sort-key': ['*', -1, ['coalesce', ['to-number', ['get', 'capacityMW']], 0]],
        },
        paint: {
          'text-color': '#E8EEF4',
          'text-halo-color': '#05070a',
          'text-halo-width': 1.25,
          'text-opacity': ['interpolate', ['linear'], ['zoom'], 8, 0, 8.35, 1],
        },
      } as LayerSpecification);
    }
  }

  if (map.getSource('data-centers')) {
    const diamond = ensureDiamondImage(map);
    const dcIcon = (m3: number, m6: number, m9: number) => [
      'interpolate', ['linear'], ['zoom'],
      3, ['/', ['*', DC_BASE_RADIUS, m3], 16],
      6, ['/', ['*', DC_BASE_RADIUS, m6], 16],
      9, ['/', ['*', DC_BASE_RADIUS, m9], 16],
    ];
    const dcColor: any = ['match', ['get', 'type'], 'Hyperscale', '#FFD166', 'Colo', '#6BE0FF', 'Edge', '#FF6BCB', 'IX', '#97A7FF', '#FFFFFF'];
    const layout = { 'icon-image': diamond || DC_DIAMOND_ID, 'icon-allow-overlap': true, 'icon-ignore-placement': true };
    if (!map.getLayer('data-centers-halo')) {
      map.addLayer({
        id: 'data-centers-halo',
        type: 'symbol',
        source: 'data-centers',
        layout: { ...layout, 'icon-size': dcIcon(BUBBLE_SCALE, BUBBLE_SCALE * 1.3, BUBBLE_SCALE * 1.6) },
        paint: { 'icon-color': dcColor, 'icon-opacity': 0.28 },
      } as LayerSpecification);
    }
    if (!map.getLayer('data-centers-fill')) {
      map.addLayer({
        id: 'data-centers-fill',
        type: 'symbol',
        source: 'data-centers',
        layout: { ...layout, 'icon-size': dcIcon(BUBBLE_SCALE * 0.7, BUBBLE_SCALE, BUBBLE_SCALE * 1.3) },
        paint: { 'icon-color': dcColor, 'icon-opacity': 0.95 },
      } as LayerSpecification);
    }
  }

  if (map.getSource('tpl-power-tiles')) {
    const subKv: any = ['coalesce', ['to-number', ['get', 'VOLTAGE']], 0];
    const subSize = (a: number[]): any => ['interpolate', ['linear'], subKv, 69, a[0], 230, a[1], 500, a[2], 765, a[3]];
    if (!map.getLayer('substations-glow')) {
      map.addLayer({
        id: 'substations-glow',
        type: 'circle',
        source: 'tpl-power-tiles',
        'source-layer': 'substations',
        minzoom: 5,
        filter: ['>=', subKv, 138],
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 5, subSize([2, 3, 6, 9]), 8, subSize([3, 5, 9, 14]), 12, subSize([8, 13, 22, 32])],
          'circle-color': '#FFFFFF',
          'circle-opacity': 0.22,
          'circle-blur': 1,
        },
      } as LayerSpecification);
    }
    if (!map.getLayer('substations-fill')) {
      map.addLayer({
        id: 'substations-fill',
        type: 'circle',
        source: 'tpl-power-tiles',
        'source-layer': 'substations',
        minzoom: 5,
        filter: ['>=', subKv, 69],
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 5, subSize([0.6, 1, 1.8, 3]), 8, subSize([1, 1.8, 3, 5]), 12, subSize([2.5, 5, 9, 14])],
          'circle-color': '#FFFFFF',
          'circle-opacity': ['interpolate', ['linear'], subKv, 69, 0.45, 230, 0.75, 500, 1],
        },
      } as LayerSpecification);
    }

    const kvNum: any = ['coalesce', ['to-number', ['get', 'VOLTAGE']], 0];
    const widthAt = (k: number[]): any => ['interpolate', ['linear'], kvNum, 69, k[0], 115, k[1], 230, k[2], 345, k[3], 500, k[4], 765, k[5]];
    const txCoreWidth: any = ['interpolate', ['linear'], ['zoom'], 3, widthAt([0.35, 0.55, 0.85, 1.25, 1.7, 2.2]), 6, widthAt([0.55, 0.85, 1.25, 1.8, 2.4, 3]), 9, widthAt([0.7, 1, 1.5, 2.2, 3, 4]), 12, widthAt([1, 1.5, 2.2, 3.2, 4.4, 6])];
    const txGlowWidth: any = ['interpolate', ['linear'], ['zoom'], 3, widthAt([1.2, 1.8, 2.6, 3.8, 5.2, 7]), 6, widthAt([2, 2.8, 4, 6, 8, 10.5]), 9, widthAt([2.8, 4, 6, 9, 12, 16]), 12, widthAt([4, 6, 9, 13, 18, 24])];
    const txGlowBlur: any = ['interpolate', ['linear'], ['zoom'], 3, 3, 6, 4, 9, 6, 12, 8];

    TX_BAND_DEFS.forEach((band) => {
      const filter = band.max > 90000
        ? ['>=', kvNum, band.min]
        : ['all', ['>=', kvNum, band.min], ['<', kvNum, band.max]];
      const coreOpacity = band.id === '69-99' ? 0.6 : (band.id === '100-229' || band.id === '230-344') ? 0.8 : 0.95;
      if (!map.getLayer(`tx-glow-${band.id}`)) {
        map.addLayer({
          id: `tx-glow-${band.id}`,
          type: 'line',
          source: 'tpl-power-tiles',
          'source-layer': 'transmission',
          filter,
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: { 'line-color': band.color, 'line-width': txGlowWidth, 'line-blur': txGlowBlur, 'line-opacity': band.glow },
        } as LayerSpecification);
      }
      if (!map.getLayer(`tx-${band.id}`)) {
        map.addLayer({
          id: `tx-${band.id}`,
          type: 'line',
          source: 'tpl-power-tiles',
          'source-layer': 'transmission',
          filter,
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: { 'line-color': band.color, 'line-width': txCoreWidth, 'line-opacity': coreOpacity },
        } as LayerSpecification);
      }
    });

    if (!map.getLayer('tx-voltage-labels')) {
      map.addLayer({
        id: 'tx-voltage-labels',
        type: 'symbol',
        source: 'tpl-power-tiles',
        'source-layer': 'transmission',
        minzoom: 8,
        filter: ['all', ['has', 'VOLTAGE'], ['>', ['coalesce', ['to-number', ['get', 'VOLTAGE']], 0], 0]],
        layout: {
          'symbol-placement': 'line',
          'symbol-spacing': 250,
          'text-field': ['concat', ['to-string', ['round', ['to-number', ['get', 'VOLTAGE']]]], ' kV'],
          'text-font': ['Noto Sans Regular'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 8, 9, 10, 11, 13, 13],
          'text-rotation-alignment': 'map',
          'text-keep-upright': true,
          'text-offset': [0, -0.6],
        },
        paint: {
          'text-color': [
            'case',
            ['>=', ['coalesce', ['to-number', ['get', 'VOLTAGE']], 0], 345], '#3B82F6',
            ['>=', ['coalesce', ['to-number', ['get', 'VOLTAGE']], 0], 230], '#8B5CF6',
            ['>=', ['coalesce', ['to-number', ['get', 'VOLTAGE']], 0], 115], '#6366F1',
            '#94A3B8',
          ],
          'text-halo-color': '#0B1220',
          'text-halo-width': 1.5,
        },
      } as LayerSpecification);
    }

    if (!map.getLayer('tx-highlighted-glow')) {
      map.addLayer({
        id: 'tx-highlighted-glow',
        type: 'line',
        source: 'tpl-power-tiles',
        'source-layer': 'transmission',
        filter: ['==', ['get', 'OBJECTID'], ''],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': '#00E5FF',
          'line-width': ['interpolate', ['linear'], ['zoom'], 3, 4, 6, 6, 9, 9, 12, 13],
          'line-opacity': 0.45,
          'line-blur': 6,
        },
      } as LayerSpecification);
    }
    if (!map.getLayer('tx-highlighted')) {
      map.addLayer({
        id: 'tx-highlighted',
        type: 'line',
        source: 'tpl-power-tiles',
        'source-layer': 'transmission',
        filter: ['==', ['get', 'OBJECTID'], ''],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': '#3B82F6',
          'line-width': ['interpolate', ['linear'], ['zoom'], 3, 1.2, 6, 1.8, 9, 2.6, 12, 3.8],
          'line-opacity': 1,
        },
      } as LayerSpecification);
    }
    if (!map.getLayer('substations-highlighted')) {
      map.addLayer({
        id: 'substations-highlighted',
        type: 'circle',
        source: 'tpl-power-tiles',
        'source-layer': 'substations',
        filter: ['==', ['get', 'OBJECTID'], ''],
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 6, 8, 12, 16],
          'circle-color': 'transparent',
          'circle-stroke-width': 3,
          'circle-stroke-color': '#FFFFFF',
        },
      } as LayerSpecification);
    }
  }

  moveToTop(map, [
    ...[...TX_BAND_DEFS].reverse().map((band) => `tx-glow-${band.id}`),
    ...[...TX_BAND_DEFS].reverse().map((band) => `tx-${band.id}`),
    'tx-voltage-labels',
    'substations-glow',
    'substations-fill',
    'data-centers-halo',
    'data-centers-fill',
    'plants-halo',
    'plants-fill',
    'plants-labels',
    'tx-highlighted-glow',
    'tx-highlighted',
    'substations-highlighted',
  ]);
}

const EMPTY: FeatureCollection = { type: 'FeatureCollection', features: [] };

export function addTestFitOverlayLayers(map: MaplibreMap) {
  if (!map.getSource('testfit-highlight')) map.addSource('testfit-highlight', { type: 'geojson', data: EMPTY });
  if (!map.getSource('testfit-footprint')) map.addSource('testfit-footprint', { type: 'geojson', data: EMPTY });

  const line = (id: string, color: string, filter: any, width: number, blur: number, opacity: number) => {
    if (map.getLayer(id)) return;
    map.addLayer({
      id,
      type: 'line',
      source: 'testfit-highlight',
      filter,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': color, 'line-width': width, 'line-blur': blur, 'line-opacity': opacity },
    });
  };
  line('testfit-line-near-glow', '#7DF9FF', ['==', ['get', 'role'], 'nearest'], 10, 4, 0.45);
  line('testfit-line-near', '#E8FBFF', ['==', ['get', 'role'], 'nearest'], 3, 0, 1);
  line('testfit-line-qual-glow', '#F2C14E', ['==', ['get', 'role'], 'qualifying'], 12, 3, 0.55);
  line('testfit-line-qual', '#FFE7A3', ['==', ['get', 'role'], 'qualifying'], 3.5, 0, 1);

  if (!map.getLayer('testfit-sub-hot')) {
    map.addLayer({
      id: 'testfit-sub-hot',
      type: 'circle',
      source: 'testfit-highlight',
      filter: ['==', ['get', 'role'], 'sub'],
      paint: {
        'circle-radius': 11,
        'circle-color': 'transparent',
        'circle-stroke-width': 3,
        'circle-stroke-color': '#FFFFFF',
      },
    });
  }
  if (!map.getLayer('testfit-footprint-fill')) {
    map.addLayer({
      id: 'testfit-footprint-fill',
      type: 'fill',
      source: 'testfit-footprint',
      paint: { 'fill-color': '#C4A46A', 'fill-opacity': 0.38 },
    });
  }
  if (!map.getLayer('testfit-footprint-line')) {
    map.addLayer({
      id: 'testfit-footprint-line',
      type: 'line',
      source: 'testfit-footprint',
      paint: { 'line-color': '#F4E4BC', 'line-width': 2 },
    });
  }
}

export function setTileHighlight(map: MaplibreMap, lineIds: string[], subId: string | null) {
  const lineFilter: any = lineIds.length
    ? ['in', ['to-string', ['get', 'OBJECTID']], ['literal', lineIds]]
    : ['==', ['get', 'OBJECTID'], ''];
  const subFilter: any = subId
    ? ['==', ['to-string', ['get', 'OBJECTID']], subId]
    : ['==', ['get', 'OBJECTID'], ''];
  if (map.getLayer('tx-highlighted')) map.setFilter('tx-highlighted', lineFilter);
  if (map.getLayer('tx-highlighted-glow')) map.setFilter('tx-highlighted-glow', lineFilter);
  if (map.getLayer('substations-highlighted')) map.setFilter('substations-highlighted', subFilter);
}
