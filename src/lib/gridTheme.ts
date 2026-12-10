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
export const mwSqrt: any = ['sqrt', ['coalesce', ['to-number', ['get', 'capacityMW']], 1]];
export const plantRadius = (extra: number): any => {
  const k = 0.68; // bubble scale (reference default 0.65)
  const ramp = (a: number[], z: number): any => ['interpolate', ['linear'], mwSqrt,
    0, a[0] * k + extra, 3, a[1] * k + extra, 10, a[2] * k + extra, 22, a[3] * k + extra, 32, a[4] * k + extra, 70, a[5] * k + extra];
  return ['interpolate', ['linear'], ['zoom'],
    3, ramp([1.4, 2.0, 3.6, 6.2, 8.2, 13], 3),
    6, ramp([2.2, 3.2, 6.0, 10, 13.5, 21], 6),
    9, ramp([3.2, 4.8, 9.0, 15, 20, 31], 9)];
};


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
