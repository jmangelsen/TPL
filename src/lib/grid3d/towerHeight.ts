/**
 * Tower and pole geometry estimated from voltage.
 *
 * OpenStreetMap sometimes carries `height` and `design`. Those win.
 * Otherwise the height is an estimate from the line voltage and must be
 * labeled "estimated height". Locations are never estimated: callers only
 * place a model on an OSM node.
 */

export type StructureKind = 'lattice' | 'monopole' | 'h-frame';

/** Voltage (kV) → typical US transmission tower height (m). */
const TOWER_KNOTS: ReadonlyArray<readonly [number, number]> = [
  [0, 16],
  [69, 24],
  [115, 29],
  [230, 40],
  [345, 48],
  [500, 55],
  [765, 64],
];

/** Distribution / sub-transmission poles are shorter than steel towers. */
const POLE_KNOTS: ReadonlyArray<readonly [number, number]> = [
  [0, 11],
  [35, 14],
  [69, 18],
  [115, 22],
];

const POLE_CAP_M = 24;
/** Used only when the line has no voltage tag. The popup says so. */
export const UNTAGGED_TOWER_HEIGHT_M = 28;
export const UNTAGGED_POLE_HEIGHT_M = 12;

function interpolate(knots: ReadonlyArray<readonly [number, number]>, voltageKv: number): number {
  const v = Math.max(0, voltageKv);
  if (v <= knots[0][0]) return knots[0][1];
  const last = knots[knots.length - 1];
  if (v >= last[0]) return last[1];
  for (let i = 1; i < knots.length; i++) {
    const [v1, h1] = knots[i];
    if (v <= v1) {
      const [v0, h0] = knots[i - 1];
      const t = (v - v0) / (v1 - v0);
      return h0 + (h1 - h0) * t;
    }
  }
  return last[1];
}

export function estimateStructureHeightM(power: 'tower' | 'pole', voltageKv: number | null): number {
  if (power === 'pole') {
    if (voltageKv == null) return UNTAGGED_POLE_HEIGHT_M;
    return Math.min(POLE_CAP_M, interpolate(POLE_KNOTS, voltageKv));
  }
  if (voltageKv == null) return UNTAGGED_TOWER_HEIGHT_M;
  return interpolate(TOWER_KNOTS, voltageKv);
}

/** OSM `height` is meters. Feet are converted. Anything else is ignored, not guessed. */
export function parseOsmHeightM(raw: string | null | undefined): number | null {
  if (raw == null) return null;
  const text = raw.trim().toLowerCase();
  if (!text) return null;
  const match = text.match(/-?\d+(\.\d+)?/);
  if (!match) return null;
  const n = Number(match[0]);
  if (!Number.isFinite(n) || n <= 0 || n > 200) return null;
  if (text.includes('ft') || text.includes("'")) return Math.round(n * 0.3048 * 10) / 10;
  return n;
}

export function structureHeight(opts: {
  power: 'tower' | 'pole';
  voltageKv: number | null;
  osmHeight: string | null | undefined;
}): { meters: number; estimated: boolean } {
  const measured = parseOsmHeightM(opts.osmHeight);
  if (measured != null) return { meters: measured, estimated: false };
  return { meters: estimateStructureHeightM(opts.power, opts.voltageKv), estimated: true };
}

function designKind(design: string | null | undefined): StructureKind | null {
  const d = (design || '').toLowerCase();
  if (!d) return null;
  if (d.includes('h-frame') || d.includes('hframe') || d.includes('h_frame') || d.includes('h frame') || d.includes('portal')) {
    return 'h-frame';
  }
  if (d.includes('monopole') || d.includes('mono-pole') || d.includes('mono pole') || d.includes('tubular')) {
    return 'monopole';
  }
  if (d.includes('lattice') || d.includes('steel tower') || d.includes('danube')) return 'lattice';
  return null;
}

/**
 * Lattice for extra-high voltage, H-frame for sub-transmission, monopole for
 * distribution and for anything tagged power=pole. An OSM design tag wins.
 */
export function classifyStructure(opts: {
  power: 'tower' | 'pole';
  voltageKv: number | null;
  design?: string | null;
}): StructureKind {
  const tagged = designKind(opts.design);
  if (tagged) return tagged;
  if (opts.power === 'pole') return 'monopole';
  const v = opts.voltageKv;
  if (v == null) return 'lattice';
  if (v >= 200) return 'lattice';
  if (v >= 69) return 'h-frame';
  return 'monopole';
}

/** One shield wire above the phases at 230 kV and up. Below that, three phases only. */
export function hasShieldWire(voltageKv: number | null): boolean {
  return voltageKv != null && voltageKv >= 230;
}

/** Horizontal phase spacing in meters. Three phases are always drawn. */
export function phaseSpacingM(voltageKv: number | null): number {
  const v = voltageKv ?? 69;
  if (v >= 500) return 11;
  if (v >= 345) return 8.5;
  if (v >= 230) return 6.5;
  if (v >= 138) return 4.2;
  if (v >= 69) return 3;
  return 1.8;
}

/** Conductor attachment, as a fraction of structure height. Shield wire uses the peak. */
export function attachmentFraction(kind: StructureKind): number {
  if (kind === 'lattice') return 0.84;
  if (kind === 'h-frame') return 0.93;
  return 0.9;
}

export const SHIELD_ATTACHMENT_FRACTION = 0.98;

/** Longest tower-to-tower span we will hang a catenary across. Longer gaps keep the flat line. */
export const MAX_CATENARY_SPAN_M = 1500;
export const MIN_CATENARY_SPAN_M = 8;
/**
 * Wood poles are drawn only for a real OSM pole on a span at least this long.
 * Shorter pole spans are distribution clutter and stay an unmapped chord.
 */
export const POLE_SPAN_MIN_M = 1500;
export const POLE_SPAN_MAX_M = 8000;

/** Tower spans stay inside the catenary window. A pole is kept only on a long span. */
export function spanIsDrawn(a: 'tower' | 'pole', b: 'tower' | 'pole', lengthM: number): boolean {
  if (!Number.isFinite(lengthM) || lengthM <= 0) return false;
  if (a === 'pole' || b === 'pole') return lengthM >= POLE_SPAN_MIN_M && lengthM <= POLE_SPAN_MAX_M;
  return lengthM >= MIN_CATENARY_SPAN_M && lengthM <= MAX_CATENARY_SPAN_M;
}
