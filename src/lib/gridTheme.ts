/* TPL grid-map theme: voltage tiers, fuel palette, bubble sizing, basemap tones. */
// ---- OpenGridWorks-style theme (colors sampled from the reference reel; our own implementation) ----
export const TX_BAND_DEFS = [
  { id: '735plus', color: '#F4F7FA', label: '735 kV+',    min: 735, max: 99999, glow: 0.38 },
  { id: '500-734', color: '#3DE8D0', label: '500-734 kV', min: 500, max: 735,   glow: 0.36 },
  { id: '345-499', color: '#22C7C9', label: '345-499 kV', min: 345, max: 500,   glow: 0.32 },
  { id: '230-344', color: '#5B63C9', label: '230-344 kV', min: 230, max: 345,   glow: 0.26 },
  { id: '100-229', color: '#4B55B8', label: '100-229 kV', min: 100, max: 230,   glow: 0.22 },
  { id: '69-99',   color: '#6B4FA8', label: '69-99 kV',   min: 60,  max: 100,   glow: 0.16 },
] as const;
export const PLANT_TECH_COLORS: Record<string, string> = {
  Solar: '#EBD94A', Wind: '#2EF5DE', Hydro: '#1BBCA9', Nuclear: '#1BFED1',
  'Natural Gas': '#A895F7', Coal: '#A6AEB8', Storage: '#FF1F6D', Oil: '#FB77A1',
  Geothermal: '#4AD9C8', Biomass: '#B8DE2D', Other: '#A2A7B2',
};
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

/**
 * Capacity gate. Below z5 only plants of 100 MW and up, below z7 only 20 MW and up,
 * and every plant from z7. The legend says smaller plants appear as you zoom in.
 */
export const PLANT_CAPACITY_FILTER: any = [
  '>=',
  ['to-number', ['coalesce', ['get', 'capacityMW'], 0]],
  ['step', ['zoom'], 100, 5, 20, 7, 0],
];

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
export const substationFillFilter: any = ['>=', SUB_KV, 69];
export const substationGlowFilter: any = ['>=', SUB_KV, 138];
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
export const GRID_BASEMAP = { land: '#05070a', water: '#0f151e', border: '#1e293b', road: '#0c1118', label: '#7a8798' };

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
    else if (id === 'waterway') set(id, 'line-color', T.water);
    else if (l.type === 'fill' && id.startsWith('landcover')) set(id, 'fill-color', T.land);
    else if (id === 'landuse_park' || id === 'landcover_wood') set(id, 'fill-color', '#070a0e');
    else if (id === 'landuse_residential') set(id, 'fill-color', '#06080c');
    else if (id === 'building' || id.startsWith('aeroway') || id.startsWith('road_area')) hide(id);
    else if (id.startsWith('railway') || id.startsWith('road_pier')) hide(id);
    else if (id.startsWith('highway') && l.type === 'line') {
      set(id, 'line-color', T.road);
      set(id, 'line-opacity', 0.9);
      if (id.includes('casing')) hide(id);
    }
    else if (id.startsWith('boundary')) { set(id, 'line-color', T.border); set(id, 'line-width', 0.8); set(id, 'line-opacity', 0.9); }
    else if (id.startsWith('highway_name') || id === 'water_name' || id.startsWith('road_oneway')) hide(id);
    else if (l.type === 'symbol' && id.startsWith('place')) {
      set(id, 'text-color', T.label);
      set(id, 'text-halo-color', '#000000');
      set(id, 'text-halo-width', 1);
      // keep only larger places so the network stays the hero
      if (['place_other', 'place_suburb', 'place_village'].includes(id)) hide(id);
    }
  }
}
