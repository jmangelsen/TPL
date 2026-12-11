/**
 * The only color and voltage-tier lookup for 3D towers, wires, and plants.
 *
 * Values come from the live map theme in src/lib/gridTheme.ts, the same
 * bands and fuel colors the 2D layers already draw. When the 3D layout
 * branch publishes src/lib/gridStyle.ts, swap the import in this file.
 * Nothing else in grid3d should name a hex color for voltage or fuel.
 */
import { PLANT_TECH_COLORS, TX_BAND_DEFS } from '../gridTheme';

export const VOLTAGE_BANDS = TX_BAND_DEFS;
export const PLANT_COLORS = PLANT_TECH_COLORS;

/** Lines and towers with no voltage tag. Not a voltage class. */
const UNTAGGED_VOLTAGE = '#9AA4B2';

export function rgba(hex: string, alpha: number): [number, number, number, number] {
  const h = hex.replace('#', '');
  return [
    parseInt(h.slice(0, 2), 16),
    parseInt(h.slice(2, 4), 16),
    parseInt(h.slice(4, 6), 16),
    alpha,
  ];
}

export function voltageHex(kv: number | null): string {
  if (kv == null) return UNTAGGED_VOLTAGE;
  const band = VOLTAGE_BANDS.find((item) => kv >= item.min && kv < item.max);
  return band?.color ?? UNTAGGED_VOLTAGE;
}

export function voltageRgba(kv: number | null, alpha = 230): [number, number, number, number] {
  return rgba(voltageHex(kv), alpha);
}

export function plantHex(tech: string | null | undefined): string {
  if (tech && PLANT_COLORS[tech]) return PLANT_COLORS[tech];
  return PLANT_COLORS.Other;
}

export function plantRgba(tech: string | null | undefined, alpha = 255): [number, number, number, number] {
  return rgba(plantHex(tech), alpha);
}

/** A darker step of the same fuel color, used for turbine blades. */
export function plantShadeRgba(tech: string | null | undefined, amount = 0.38, alpha = 255): [number, number, number, number] {
  const [r, g, b] = plantRgba(tech, alpha);
  return [Math.round(r * amount), Math.round(g * amount), Math.round(b * amount), alpha];
}
