/* TPL grid-map theme: voltage tiers, fuel palette, bubble sizing, basemap tones.
   Canonical colors and zoom tiers live in gridStyle.ts. */
import { FUEL_PALETTE, PLANT_CAPACITY_FILTER as PLANT_MW_FILTER, VOLTAGE_TIERS } from './gridStyle';
import { primaryNameField } from './map/labels';
import { BASEMAP_WATER, BASEMAP_WATERWAY, basemapWaterwayWidth } from './terrain/cityStyle';
import { ensureVectorGround } from './terrain/groundStyle';

export const TX_BAND_DEFS = VOLTAGE_TIERS.map((tier) => ({
  id: tier.id,
  color: tier.color,
  label: tier.label,
  min: tier.minKv,
  max: tier.maxKv,
  glow: tier.glow,
  minZoom: tier.minZoom,
}));
export const PLANT_TECH_COLORS: Record<string, string> = { ...FUEL_PALETTE };
export const PLANT_COLOR_EXPR: any = ['match', ['get', 'plantType'],
  ...Object.entries(PLANT_TECH_COLORS).filter(([k]) => k !== 'Other').flat(), PLANT_TECH_COLORS.Other];
/** sqrt(MW). A circle's area tracks capacity; the radius is linear in this value. */
export const mwSqrt: any = ['sqrt', ['max', 0, ['coalesce', ['to-number', ['get', 'capacityMW']], 0]]];

/**
 * Plants larger than this draw at the top of the curve.
 * A multi-GW unit cannot grow past the zoom's max radius.
 */
export const PLANT_RADIUS_CAP_MW = 2500;

/**
 * Drawn radius in pixels. min is a 0 MW dot, max is the cap.
 * z3–z4 stay in about 1–3 px, z6 in about 2–6 px, and z9+ keeps the previous close-zoom sizes.
 */
const PLANT_RADIUS_STOPS: { z: number; min: number; max: number }[] = [
  { z: 3, min: 1.0, max: 3.0 },
  { z: 4, min: 1.2, max: 3.2 },
  { z: 6, min: 1.8, max: 6.0 },
  { z: 9, min: 2.2, max: 20 },
];

const PLANT_CAP_SQRT = Math.sqrt(PLANT_RADIUS_CAP_MW);

/** Pixel radius at a zoom, matching the map expression. Used by the legend size key. */
export function plantRadiusPx(zoom: number, capacityMW: number): number {
  const stops = PLANT_RADIUS_STOPS;
  let minR = stops[0].min;
  let maxR = stops[0].max;
  if (zoom >= stops[stops.length - 1].z) {
    minR = stops[stops.length - 1].min;
    maxR = stops[stops.length - 1].max;
  } else if (zoom > stops[0].z) {
    let i = 0;
    while (i < stops.length - 1 && stops[i + 1].z < zoom) i++;
    const a = stops[i];
    const b = stops[i + 1];
    const t = (zoom - a.z) / (b.z - a.z);
    minR = a.min + (b.min - a.min) * t;
    maxR = a.max + (b.max - a.max) * t;
  }
  const s = Math.min(Math.sqrt(Math.max(0, capacityMW)), PLANT_CAP_SQRT);
  return minR + (maxR - minR) * (s / PLANT_CAP_SQRT);
}

/** Close-zoom (z9+) diameters. The map uses the same curve, compressed at low zoom. */
export const PLANT_SIZE_KEY: { mw: number; label: string; radius: number }[] = [
  { mw: 100, label: '100' },
  { mw: 500, label: '500' },
  { mw: 1000, label: '1,000' },
  { mw: 2500, label: '2,500+' },
].map((row) => ({ ...row, radius: Math.round(plantRadiusPx(9, row.mw) * 10) / 10 }));

function capacityRamp(minR: number, maxR: number): any {
  return ['interpolate', ['linear'], mwSqrt, 0, minR, PLANT_CAP_SQRT, maxR];
}

/**
 * Circle radius. `extra` is pixels added at every zoom stop, or one value per stop (z3, z4, z6, z9).
 * One zoom interpolate only — MapLibre rejects a second zoom step inside the same expression.
 * Above 2,500 MW the radius stays at that zoom's max.
 */
export const plantRadius = (extra: number | number[] = 0): any => {
  const extras = typeof extra === 'number' ? PLANT_RADIUS_STOPS.map(() => extra) : extra;
  const expr: any[] = ['interpolate', ['linear'], ['zoom']];
  PLANT_RADIUS_STOPS.forEach((stop, i) => {
    const pad = extras[i] ?? 0;
    expr.push(stop.z, capacityRamp(stop.min + pad, stop.max + pad));
  });
  return expr;
};

/** Halo padding at z3, z4, z6, z9. Small while zoomed out so the glow does not redraw the big circles. */
export const PLANT_HALO_EXTRA = [0.3, 0.4, 1.0, 3.5];
export const plantFillOpacity: any = ['interpolate', ['linear'], ['zoom'], 3, 0.48, 5, 0.55, 6, 0.72, 7, 0.88, 9, 0.92];
export const plantStrokeWidth: any = ['interpolate', ['linear'], ['zoom'], 3, 0, 5.99, 0, 6, 0.2, 8, 0.4, 9, 0.5];
export const plantHaloOpacity: any = ['interpolate', ['linear'], ['zoom'], 3, 0.04, 5, 0.07, 6, 0.14, 9, 0.28];
export const plantHaloBlur: any = ['interpolate', ['linear'], ['zoom'], 3, 0.15, 6, 0.4, 9, 0.9];

/**
 * Invisible tap target. A constant size per zoom (one zoom expression).
 * The drawn circle is also queried, so a plant that grows past this at close zoom stays clickable.
 */
export function plantHitRadius(): any {
  return ['interpolate', ['linear'], ['zoom'], 2, 13, 6, 12, 9, 11, 12, 12];
}

/** Capacity gate from gridStyle: 500 MW nationally, then 200, 50, 10, then every plant. */
export const PLANT_CAPACITY_FILTER: any = PLANT_MW_FILTER;

export function plantLayerPaint(kind: 'fill' | 'halo' | 'hit'): Record<string, any> {
  if (kind === 'hit') {
    return {
      'circle-radius': plantHitRadius(),
      'circle-color': '#000000',
      'circle-opacity': 0,
      'circle-stroke-width': 0,
    };
  }
  if (kind === 'halo') {
    return {
      'circle-radius': plantRadius(PLANT_HALO_EXTRA),
      'circle-color': PLANT_COLOR_EXPR,
      'circle-opacity': plantHaloOpacity,
      'circle-blur': plantHaloBlur,
    };
  }
  return {
    'circle-radius': plantRadius(0),
    'circle-color': PLANT_COLOR_EXPR,
    'circle-opacity': plantFillOpacity,
    'circle-stroke-width': plantStrokeWidth,
    'circle-stroke-color': 'rgba(255,255,255,0.35)',
  };
}

const SUB_KV: any = ['coalesce', ['to-number', ['get', 'VOLTAGE']], 0];
function subSize(radii: number[]): any {
  return ['interpolate', ['linear'], SUB_KV, 69, radii[0], 230, radii[1], 500, radii[2], 765, radii[3]];
}

/** Substation dots. Small and faint at the zoom they first appear; the close-zoom sizes stay put. */
export const substationFillRadius: any = ['interpolate', ['linear'], ['zoom'],
  5, subSize([0.7, 1.0, 1.5, 2.2]),
  6, subSize([0.9, 1.3, 2.0, 2.8]),
  8, subSize([1.1, 1.8, 3.0, 5.0]),
  12, subSize([2.5, 5, 9, 14]),
];
export const substationGlowRadius: any = ['interpolate', ['linear'], ['zoom'],
  5, subSize([1.0, 1.4, 2.0, 2.8]),
  6, subSize([1.4, 2.0, 3.0, 4.0]),
  8, subSize([2.2, 3.6, 6.5, 9.5]),
  12, subSize([6, 10, 16, 22]),
];
function subFillOpacity(scale: number): any {
  return ['interpolate', ['linear'], SUB_KV, 69, 0.5 * scale, 230, 0.78 * scale, 500, scale];
}
/** One zoom interpolate; each stop is a voltage ramp. Nested zoom expressions are rejected. */
export const substationFillOpacity: any = ['interpolate', ['linear'], ['zoom'],
  5, subFillOpacity(0.5),
  6, subFillOpacity(0.7),
  8, subFillOpacity(1),
];
export const substationGlowOpacity: any = ['interpolate', ['linear'], ['zoom'], 5, 0.06, 6, 0.1, 8, 0.18, 12, 0.22];
/** 345 kV substations from a regional zoom; lower classes appear as you zoom in. */
export const substationFillFilter: any = ['>=', SUB_KV, ['step', ['zoom'], 345, 7, 230, 9, 100, 11, 69]];
export const substationGlowFilter: any = ['>=', SUB_KV, ['step', ['zoom'], 345, 8, 230, 10, 138]];
export function substationHitRadius(): any {
  return ['interpolate', ['linear'], ['zoom'], 5, 12, 8, 11, 12, 12];
}

/** Data-center diamond, in icon-size units (32px image at size 1). Smaller and fainter while zoomed out. */
const DC_BASE_RADIUS: any = [
  'interpolate', ['linear'], ['sqrt', ['max', 0, ['coalesce', ['to-number', ['get', 'powerDrawMW']], 50]]],
  0, 3,
  Math.sqrt(2500), 5,
  100, 7,
  300, 10,
  1000, 14,
];
function dcIconSize(stops: [number, number][]): any {
  const expr: any[] = ['interpolate', ['linear'], ['zoom']];
  for (const [z, m] of stops) expr.push(z, ['/', ['*', DC_BASE_RADIUS, m], 16]);
  return expr;
}
/** Fill multipliers keep the previous z9 size (0.65 × 1.3). Low zoom is about a third of that. */
export const dcFillIconSize: any = dcIconSize([[3, 0.22], [4, 0.32], [6, 0.55], [9, 0.845]]);
export const dcHaloIconSize: any = dcIconSize([[3, 0.28], [4, 0.38], [6, 0.7], [9, 1.04]]);
export const dcFillOpacity: any = ['interpolate', ['linear'], ['zoom'], 3, 0.4, 5, 0.55, 6, 0.75, 9, 0.95];
export const dcHaloOpacity: any = ['interpolate', ['linear'], ['zoom'], 3, 0.06, 6, 0.14, 9, 0.28];


// Basemap restyle (applied on top of the OpenFreeMap dark style)
export const GRID_BASEMAP = { land: '#05070a', water: BASEMAP_WATER, border: '#1e293b', road: '#6e7884', label: '#7a8798' };

/** Restyle the OpenFreeMap dark basemap to the near-black grid-map look. Safe to call after style load. */
export function restyleBasemap(map: any) {
  const T = GRID_BASEMAP;
  const style = map.getStyle?.();
  if (!style) return;
  const set = (id: string, prop: string, val: any) => { try { map.setPaintProperty(id, prop, val); } catch { /* layer lacks prop */ } };
  const hide = (id: string) => { try { map.setLayoutProperty(id, 'visibility', 'none'); } catch { /* ignore */ } };
  for (const l of style.layers as any[]) {
    const id: string = l.id;
    if (l.type === 'background') set(id, 'background-color', T.land);
    else if (id === 'water') set(id, 'fill-color', T.water);
    else if (id === 'waterway' || id.includes('waterway')) {
      // Class and zoom set the width. The blue stays clear of the voltage hues.
      set(id, 'line-color', BASEMAP_WATERWAY);
      set(id, 'line-width', basemapWaterwayWidth());
      set(id, 'line-opacity', 0.72);
    }
    else if (l.type === 'fill' && /pattern|hatch/i.test(id) && !id.startsWith('landcover') && !id.startsWith('landuse')) hide(id);
    else if (id === 'landcover_wood' || id === 'landcover_grass' || id === 'landcover_ice_shelf' || id === 'landcover_glacier') {
      try { map.setPaintProperty(id, 'fill-pattern', undefined); } catch { /* solid color instead of a hatch */ }
      try { map.setLayoutProperty(id, 'visibility', 'none'); } catch { /* tpl-landcover replaces it */ }
    }
    else if (id === 'landuse_park' || id === 'landuse_residential') {
      try { map.setLayoutProperty(id, 'visibility', 'none'); } catch { /* tpl-landuse replaces it */ }
    }
    else if (id === 'building' || id.startsWith('aeroway') || id.startsWith('road_area')) hide(id);
    else if (id.startsWith('railway') || id.startsWith('road_pier')) hide(id);
    else if (id.startsWith('highway') && l.type === 'line') {
      // One stroke. The style's casing and the subtle copy sit beside the fill.
      if (id.includes('casing') || id.includes('subtle')) hide(id);
      else {
        const major = /motorway|trunk|primary|major/.test(id);
        set(id, 'line-color', major ? '#7a6e62' : '#6a6056');
        set(id, 'line-opacity', 0.95);
        try { map.setLayoutProperty(id, 'line-join', 'round'); } catch { /* optional */ }
        try { map.setLayoutProperty(id, 'line-cap', 'round'); } catch { /* optional */ }
      }
    }
    else if (id.startsWith('boundary') || id.includes('boundary')) tuneBoundary(map, id);
    else if (l['source-layer'] === 'transportation_name' || id.startsWith('highway_name') || id.startsWith('road_name')) tuneStreetNames(map, id);
    else if (id === 'water_name') {
      try { map.setLayerZoomRange(id, 11, 24); } catch { /* optional */ }
      set(id, 'text-color', '#8eb4c8');
      set(id, 'text-halo-color', '#000000');
      set(id, 'text-halo-width', 1.2);
    }
    else if (id.startsWith('road_oneway')) hide(id);
    else if (l.type === 'symbol' && /aeroway|airport|poi|housenumber/i.test(id)) {
      try { map.setLayerZoomRange(id, 12, 24); } catch { /* optional */ }
      try { map.setLayoutProperty(id, 'text-allow-overlap', false); } catch { /* optional */ }
      try { map.setLayoutProperty(id, 'text-optional', true); } catch { /* optional */ }
      try { map.setLayoutProperty(id, 'text-padding', 10); } catch { /* optional */ }
    }
    else if (l.type === 'symbol' && id.startsWith('place')) tunePlace(map, id, set);
  }
  ensureHighwayShields(map);
  liftRoadNames(map);
  keepLabelsInFrame(map);
  try { ensureVectorGround(map, 0); } catch { /* ground fills are optional until the vector source exists */ }
}

/** Drop glyphs that would paint past the screen edge, and keep type a constant pixel size when pitched. */
export function keepLabelsInFrame(map: any): void {
  const layers = map.getStyle?.()?.layers ?? [];
  for (const layer of layers) {
    if (layer.type !== 'symbol') continue;
    try { map.setLayoutProperty(layer.id, 'symbol-avoid-edges', true); } catch { /* not a text symbol */ }
    try { map.setLayoutProperty(layer.id, 'text-pitch-alignment', 'viewport'); } catch { /* line placement differs */ }
  }
}

const SHIELD_REFS = ['I 25', 'I-25', 'US 287', 'US-287', 'US 36', 'US-36', 'SH 119', 'CO 119', 'I 70', 'I-70'];

/** A transportation_name ref is one of the regional shields this map calls out. */
export function isRegionalShield(ref: string | null | undefined): boolean {
  if (!ref) return false;
  return ref.split(/[;,]/).some((part) => SHIELD_REFS.includes(part.trim()));
}

function tuneBoundary(map: any, id: string): void {
  const set = (prop: string, val: any) => { try { map.setPaintProperty(id, prop, val); } catch { /* optional */ } };
  const hide = () => { try { map.setLayoutProperty(id, 'visibility', 'none'); } catch { /* optional */ } };
  if (/country|admin[-_]?0|(^|[_-])2$/.test(id)) {
    try { map.setLayoutProperty(id, 'visibility', 'visible'); } catch { /* optional */ }
    set('line-color', '#9eb0c8');
    set('line-width', ['interpolate', ['linear'], ['zoom'], 1, 3.2, 4, 2.2, 7, 1.1]);
    set('line-blur', ['interpolate', ['linear'], ['zoom'], 1, 7, 5, 3, 8, 0.4]);
    set('line-opacity', ['interpolate', ['linear'], ['zoom'], 1, 0.9, 6, 0.45, 9, 0.12]);
    return;
  }
  if (/state|admin[-_]?1|(^|[_-])3$/.test(id)) {
    try { map.setLayoutProperty(id, 'visibility', 'visible'); } catch { /* optional */ }
    set('line-color', '#243044');
    set('line-width', 0.7);
    set('line-blur', 0.3);
    set('line-opacity', ['interpolate', ['linear'], ['zoom'], 4, 0.2, 7, 0.4, 10, 0.15]);
    return;
  }
  hide();
}

/** Upright primary name. The ref after a semicolon is not drawn. */
export function styleRoadNameLayer(map: any, id: string): void {
  try { map.setLayoutProperty(id, 'visibility', 'visible'); } catch { /* optional */ }
  try { map.setLayerZoomRange(id, 13, 24); } catch { /* optional */ }
  try { map.setLayoutProperty(id, 'text-size', ['interpolate', ['linear'], ['zoom'], 13, 11, 15, 13, 19, 13]); } catch { /* optional */ }
  if (!/shield/.test(id)) {
    try { map.setLayoutProperty(id, 'text-field', primaryNameField()); } catch { /* optional */ }
  }
  try { map.setLayoutProperty(id, 'text-keep-upright', true); } catch { /* optional */ }
  try { map.setLayoutProperty(id, 'text-rotation-alignment', 'map'); } catch { /* optional */ }
  try { map.setLayoutProperty(id, 'text-pitch-alignment', 'viewport'); } catch { /* optional */ }
  try { map.setLayoutProperty(id, 'text-max-angle', 30); } catch { /* optional */ }
  try { map.setLayoutProperty(id, 'symbol-spacing', 420); } catch { /* optional */ }
  try { map.setLayoutProperty(id, 'text-allow-overlap', false); } catch { /* optional */ }
  try { map.setLayoutProperty(id, 'text-ignore-placement', false); } catch { /* optional */ }
  try { map.setLayoutProperty(id, 'text-padding', 10); } catch { /* optional */ }
  try { map.setLayoutProperty(id, 'text-optional', true); } catch { /* optional */ }
  try { map.setPaintProperty(id, 'text-color', '#e7edf4'); } catch { /* optional */ }
  try { map.setPaintProperty(id, 'text-halo-color', '#0b1016'); } catch { /* optional */ }
  try { map.setPaintProperty(id, 'text-halo-width', 1.3); } catch { /* optional */ }
}

function tuneStreetNames(map: any, id: string): void {
  styleRoadNameLayer(map, id);
}

/** Road names paint above transmission strokes, including the deck overlay. */
export function liftRoadNames(map: any): void {
  const layers = map.getStyle?.()?.layers ?? [];
  for (const layer of layers) {
    if (layer.type !== 'symbol') continue;
    const sourceLayer = (layer as { 'source-layer'?: string })['source-layer'];
    const id = layer.id as string;
    if (sourceLayer !== 'transportation_name' && !id.startsWith('highway_name') && !id.startsWith('road_name') && id !== 'tpl-highway-shield') continue;
    try { map.moveLayer(id); } catch { /* style settling */ }
  }
  // moveLayer fires a map error even when the caller catches the throw. The
  // notes layer is created later, so only move it once it is in the style.
  if (map.getLayer?.('tpl-place-notes')) {
    try { map.moveLayer('tpl-place-notes'); } catch { /* notes sit above road names and yield to them */ }
  }
}

function tunePlace(map: any, id: string, set: (id: string, prop: string, val: any) => void): void {
  try { map.setLayoutProperty(id, 'visibility', 'visible'); } catch { /* optional */ }
  const minor = /suburb|village|other|hamlet|neighbour|neighborhood|locality|island/.test(id);
  try { map.setLayerZoomRange(id, minor ? 11.5 : 4, 24); } catch { /* optional */ }
  set(id, 'text-color', '#c5d0dc');
  set(id, 'text-halo-color', '#000000');
  set(id, 'text-halo-width', 1.4);
  try {
    map.setLayoutProperty(id, 'text-size', ['interpolate', ['linear'], ['zoom'], 4, 12, 7, 14, 11, 16, 14, 15]);
    map.setLayoutProperty(id, 'text-allow-overlap', false);
    map.setLayoutProperty(id, 'text-ignore-placement', false);
    map.setLayoutProperty(id, 'text-padding', minor ? 14 : 10);
    map.setLayoutProperty(id, 'text-optional', true);
  } catch { /* symbol layout differs */ }
}

function ensureHighwayShields(map: any): void {
  if (!map.getSource?.('openmaptiles') || map.getLayer?.('tpl-highway-shield')) return;
  try {
    map.addLayer({
      id: 'tpl-highway-shield',
      type: 'symbol',
      source: 'openmaptiles',
      'source-layer': 'transportation_name',
      minzoom: 6,
      maxzoom: 13,
      filter: ['any', ...SHIELD_REFS.map((ref) => ['in', ref, ['coalesce', ['get', 'ref'], '']])],
      layout: {
        'symbol-placement': 'line',
        'symbol-spacing': 220,
        'text-field': ['get', 'ref'],
        'text-font': ['Noto Sans Regular'],
        'text-size': 12,
        'text-allow-overlap': false,
        'text-ignore-placement': false,
        'text-padding': 6,
        'text-optional': true,
      },
      paint: {
        'text-color': '#101418',
        'text-halo-color': '#d5dde8',
        'text-halo-width': 5,
      },
    });
  } catch (err) {
    console.warn('[map] highway shields skipped', err);
  }
}
