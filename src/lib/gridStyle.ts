/**
 * Fuel palette and voltage / plant zoom tiers for the grid map.
 *
 * This is the module the rest of the map should import, including any 3D
 * grid-asset code under src/lib/grid3d. gridTheme.ts re-exports the palette
 * and the capacity filter so older call sites stay on the same colors.
 *
 * Voltage colors follow the OpenInfraMap hierarchy (cool and thin at low kV,
 * warm and thick at high kV) rather than copying that site's stylesheet.
 * Plant marks stay hidden until the zoom tier says they belong in the view.
 */

export type FuelSpec = {
  id: string;
  label: string;
  color: string;
};

/** Colorblind-safe fuel colors. Shape of the icon is the second channel. */
export const FUEL_TYPES: FuelSpec[] = [
  { id: 'Nuclear', label: 'Nuclear', color: '#C77DFF' },
  { id: 'Coal', label: 'Coal', color: '#E6E6E6' },
  { id: 'Natural Gas', label: 'Gas', color: '#4C78DB' },
  { id: 'Oil', label: 'Oil', color: '#E07A3D' },
  { id: 'Hydro', label: 'Hydro', color: '#3DB8C9' },
  { id: 'Wind', label: 'Wind', color: '#3DDC97' },
  { id: 'Solar', label: 'Solar', color: '#F2C14E' },
  { id: 'Storage', label: 'Battery', color: '#F26D8A' },
  { id: 'Geothermal', label: 'Geothermal', color: '#B85C38' },
  { id: 'Biomass', label: 'Biomass', color: '#8FBF4A' },
  { id: 'Other', label: 'Other', color: '#9AA0A6' },
];

export const FUEL_PALETTE: Record<string, string> = Object.fromEntries(
  FUEL_TYPES.map((fuel) => [fuel.id, fuel.color]),
);
/** Card fuel mix uses "Battery" for the same plants the tiles call Storage. */
FUEL_PALETTE.Battery = FUEL_PALETTE.Storage;

/**
 * Landmark for the largest campuses. This is not a fuel: Solar is #F2C14E,
 * the 100–229 kV band is #E2C14A, and the catalog diamonds use their own hues.
 * Antique gold stays on the building mark.
 */
export const CAMPUS_LANDMARK = {
  id: 'data-centers',
  label: 'Data centers',
  color: '#E0B15A',
};

export type VoltageTier = {
  id: string;
  label: string;
  minKv: number;
  maxKv: number;
  color: string;
  /** First zoom at which this band is drawn. */
  minZoom: number;
  glow: number;
};

/**
 * High voltage is on from the national view. 230 kV waits until a regional zoom,
 * 100–229 kV until a closer one, and under 100 kV until the local view.
 */
export const VOLTAGE_TIERS: VoltageTier[] = [
  { id: '735plus', label: '735 kV+', minKv: 735, maxKv: 99999, color: '#F4F7FA', minZoom: 2, glow: 0.16 },
  { id: '500-734', label: '500–734 kV', minKv: 500, maxKv: 735, color: '#C45CFF', minZoom: 2, glow: 0.15 },
  { id: '345-499', label: '345–499 kV', minKv: 345, maxKv: 500, color: '#E23B3B', minZoom: 2, glow: 0.14 },
  { id: '230-344', label: '230–344 kV', minKv: 230, maxKv: 345, color: '#E07A2F', minZoom: 5, glow: 0.1 },
  { id: '100-229', label: '100–229 kV', minKv: 100, maxKv: 230, color: '#E2C14A', minZoom: 7, glow: 0.08 },
  { id: '69-99', label: '69–99 kV', minKv: 60, maxKv: 100, color: '#3CB371', minZoom: 9, glow: 0.06 },
];

/** Core line opacity once a tier has faded in. */
export function tierCoreOpacity(id: string): number {
  if (id === '69-99') return 0.7;
  if (id === '100-229' || id === '230-344') return 0.85;
  return 0.95;
}

/** Opacity rises across half a zoom level so a tier does not pop in. */
export function zoomFade(minZoom: number, full: number): any[] {
  const start = Math.max(0, Math.round((minZoom - 0.5) * 100) / 100);
  const end = Math.round((minZoom + 0.2) * 100) / 100;
  return ['interpolate', ['linear'], ['zoom'], start, 0, end, full];
}

/** Line and label color from voltage. Low kV is the default stop. */
export const VOLTAGE_COLOR_EXPR: any[] = [
  'step',
  ['coalesce', ['to-number', ['get', 'VOLTAGE']], 0],
  '#3CB371',
  100, '#E2C14A',
  230, '#E07A2F',
  345, '#E23B3B',
  500, '#C45CFF',
  735, '#F4F7FA',
];

const PLANT_MW: any[] = ['to-number', ['coalesce', ['get', 'capacityMW'], 0]];

/**
 * Nameplate gate. National view is 500 MW and up, then 200, 50, 10, then every plant.
 */
export function plantMinMw(zoom: number): number {
  if (zoom < 4.5) return 500;
  if (zoom < 6) return 200;
  if (zoom < 8) return 50;
  if (zoom < 10) return 10;
  return 0;
}

export const PLANT_CAPACITY_FILTER: any[] = [
  '>=',
  PLANT_MW,
  ['step', ['zoom'], 500, 4.5, 200, 6, 50, 8, 10, 10, 0],
];

/** Labels wait longer than the dots so a pitched horizon is not a field of names. */
export const PLANT_LABEL_FILTER: any[] = [
  'all',
  PLANT_CAPACITY_FILTER,
  ['!=', ['coalesce', ['get', 'name'], ['get', 'Plant_Name'], ''], ''],
  ['>=', PLANT_MW, ['step', ['zoom'], 500, 10, 200, 11.5, 50, 13, 0]],
];

/** Substations follow the same ladder: 345 kV at a regional zoom, lower classes closer in. */
export const SUBSTATION_ZOOM_FILTER: any[] = [
  '>=',
  ['coalesce', ['to-number', ['get', 'VOLTAGE']], 0],
  ['step', ['zoom'], 345, 7, 230, 9, 100, 11, 69],
];

export function fuelIconId(tech: string): string {
  const key = tech === 'Battery' ? 'Storage' : tech;
  return `tpl-fuel-${key.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
}

export function fuelIconExpression(): any[] {
  const pairs: unknown[] = ['match', ['get', 'plantType']];
  for (const fuel of FUEL_TYPES) pairs.push(fuel.id, fuelIconId(fuel.id));
  pairs.push(fuelIconId('Other'));
  return pairs;
}

type IconHost = {
  hasImage: (id: string) => boolean;
  addImage: (id: string, image: ImageData, options?: { pixelRatio?: number }) => void;
};

/** 32px fuel marks (pixel ratio 2). Safe to call more than once. */
export function ensureFuelIcons(map: IconHost): void {
  if (typeof document === 'undefined') return;
  for (const fuel of FUEL_TYPES) {
    const id = fuelIconId(fuel.id);
    if (map.hasImage(id)) continue;
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const ctx = canvas.getContext('2d');
    if (!ctx) continue;
    drawFuelMark(ctx, fuel.id, fuel.color);
    map.addImage(id, ctx.getImageData(0, 0, 64, 64), { pixelRatio: 2 });
  }
}

function drawFuelMark(ctx: CanvasRenderingContext2D, id: string, color: string): void {
  ctx.clearRect(0, 0, 64, 64);
  ctx.save();
  ctx.translate(32, 32);
  ctx.fillStyle = color;
  ctx.strokeStyle = '#0c1016';
  ctx.lineWidth = 4;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  const disk = (r: number) => {
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  };
  if (id === 'Coal') {
    ctx.beginPath();
    ctx.roundRect(-18, -18, 36, 36, 6);
    ctx.fill();
    ctx.stroke();
  } else if (id === 'Oil') {
    ctx.beginPath();
    ctx.moveTo(0, -22);
    ctx.lineTo(18, 0);
    ctx.lineTo(0, 22);
    ctx.lineTo(-18, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else if (id === 'Hydro') {
    ctx.beginPath();
    ctx.moveTo(0, -22);
    ctx.bezierCurveTo(18, -6, 16, 14, 0, 22);
    ctx.bezierCurveTo(-16, 14, -18, -6, 0, -22);
    ctx.fill();
    ctx.stroke();
  } else if (id === 'Wind') {
    disk(8);
    ctx.beginPath();
    for (let i = 0; i < 3; i++) {
      const a = (i * Math.PI * 2) / 3 - Math.PI / 2;
      ctx.moveTo(Math.cos(a) * 8, Math.sin(a) * 8);
      ctx.lineTo(Math.cos(a) * 24, Math.sin(a) * 24);
    }
    ctx.stroke();
  } else if (id === 'Solar') {
    disk(10);
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      ctx.moveTo(Math.cos(a) * 16, Math.sin(a) * 16);
      ctx.lineTo(Math.cos(a) * 24, Math.sin(a) * 24);
    }
    ctx.stroke();
  } else if (id === 'Storage') {
    ctx.beginPath();
    ctx.roundRect(-16, -20, 32, 40, 5);
    ctx.fill();
    ctx.stroke();
    ctx.fillRect(-6, -26, 12, 8);
  } else if (id === 'Geothermal') {
    ctx.beginPath();
    ctx.moveTo(0, -22);
    ctx.lineTo(20, 18);
    ctx.lineTo(-20, 18);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else if (id === 'Biomass') {
    disk(16);
    ctx.beginPath();
    ctx.ellipse(6, -2, 8, 14, -0.6, 0, Math.PI * 2);
    ctx.stroke();
  } else if (id === 'Nuclear') {
    disk(20);
    ctx.beginPath();
    ctx.arc(0, 0, 6, 0, Math.PI * 2);
    ctx.stroke();
  } else if (id === 'Other') {
    ctx.beginPath();
    ctx.arc(0, 0, 16, 0, Math.PI * 2);
    ctx.stroke();
  } else {
    disk(18);
  }
  ctx.restore();
}
