import { VOLTAGE_BANDS, voltageRgba } from './styleAdapter';

/** OSM `voltage` is volts. Values that already look like kV (a bare "500") are accepted. */
export function parseVoltageKv(raw: string | null | undefined): number | null {
  if (raw == null) return null;
  const text = raw.trim().toLowerCase();
  if (!text) return null;
  let max = 0;
  for (const part of text.split(/[;,]/)) {
    const match = part.match(/\d+(\.\d+)?/);
    if (!match) continue;
    const n = Number(match[0]);
    if (!Number.isFinite(n) || n <= 0) continue;
    const kv = part.includes('kv') || n < 1000 ? n : n / 1000;
    if (kv > max) max = kv;
  }
  return max > 0 ? max : null;
}

export function voltageBandId(kv: number): string | null {
  for (const band of VOLTAGE_BANDS) {
    if (kv >= band.min && kv < band.max) return band.id;
  }
  if (kv >= 735) return '735plus';
  return null;
}

export function voltageAllowed(kv: number | null, bands: Record<string, boolean> | null): boolean {
  if (!bands) return true;
  if (kv == null) return true;
  const id = voltageBandId(kv);
  if (!id) return true;
  return bands[id] !== false;
}

export function voltageColor(kv: number | null): [number, number, number, number] {
  return voltageRgba(kv);
}
