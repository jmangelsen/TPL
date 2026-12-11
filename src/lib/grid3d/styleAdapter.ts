/**
 * The only color and voltage-tier lookup for 3D towers, wires, and plants.
 * Colors and zoom tiers come from src/lib/gridStyle.ts, the same module the
 * 2D lines, fuel icons, and legend use. Nothing else in grid3d names a hex
 * color for voltage or fuel.
 */
import { FUEL_PALETTE, VOLTAGE_TIERS } from '../gridStyle';

export const VOLTAGE_BANDS = VOLTAGE_TIERS.map((tier) => ({
  id: tier.id,
  color: tier.color,
  label: tier.label,
  min: tier.minKv,
  max: tier.maxKv,
  minZoom: tier.minZoom,
}));

export const PLANT_COLORS: Record<string, string> = { ...FUEL_PALETTE };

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

/** A voltage class stays out of the model pass until its gridStyle zoom tier. */
export function voltageShownAtZoom(kv: number | null, zoom: number): boolean {
  if (kv == null) return zoom >= VOLTAGE_BANDS[VOLTAGE_BANDS.length - 1].minZoom;
  const band = VOLTAGE_BANDS.find((item) => kv >= item.min && kv < item.max);
  return band ? zoom >= band.minZoom : true;
}

export function voltageRgba(kv: number | null, alpha = 230): [number, number, number, number] {
  return rgba(voltageHex(kv), alpha);
}

const CONDUCTOR_STEEL: [number, number, number] = [54, 60, 68];
const TOWER_STEEL: [number, number, number] = [206, 210, 214];

function mixRgb(
  base: [number, number, number],
  tint: [number, number, number, number],
  amount: number,
  alpha: number,
): [number, number, number, number] {
  const t = Math.max(0, Math.min(1, amount));
  return [
    Math.round(base[0] * (1 - t) + tint[0] * t),
    Math.round(base[1] * (1 - t) + tint[1] * t),
    Math.round(base[2] * (1 - t) + tint[2] * t),
    alpha,
  ];
}

/** Realistic conductors: dark metal with a faint voltage tint. */
export function conductorRgba(kv: number | null): [number, number, number, number] {
  return mixRgb(CONDUCTOR_STEEL, voltageRgba(kv, 255), 0.16, 235);
}

/** Realistic towers stay steel so the lattice reads, with a small voltage tint. */
export function towerSteelRgba(kv: number | null): [number, number, number, number] {
  return mixRgb(TOWER_STEEL, voltageRgba(kv, 255), 0.2, 255);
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
