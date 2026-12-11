/**
 * Catenary sag for transmission spans.
 *
 * The curve is the equal-parameter catenary hung under the straight chord
 * between the two attachment points:
 *
 *   drop(t) = sag * (cosh((t - 0.5) * D / a) - cosh(D / (2a))) / (1 - cosh(D / (2a)))
 *
 * where `a` solves sag = a * (cosh(D / (2a)) - 1). Ends stay on the chord.
 * A parabolic sag is the small-angle limit of this curve; the solver keeps
 * the real cosh shape, which matters on long 500 kV spans.
 */

const MAX_SAG_RATIO = 0.12;

/** Horizontal sag as a fraction of span. Higher voltage sags a little more. */
export function sagRatio(voltageKv: number | null): number {
  if (voltageKv != null && voltageKv >= 230) return 0.025;
  if (voltageKv != null && voltageKv >= 69) return 0.02;
  return 0.015;
}

/** Midspan sag in meters. Clamped so a short span still reads and a long one stays physical. */
export function sagMeters(spanM: number, voltageKv: number | null): number {
  if (!(spanM > 0)) return 0;
  const raw = spanM * sagRatio(voltageKv);
  return Math.min(Math.max(raw, 0.35), spanM * MAX_SAG_RATIO);
}

/**
 * Catenary parameter `a` (meters) for a span of length `spanM` with midspan sag `sagM`.
 * Returns Infinity when the sag is degenerate (the curve is the chord).
 */
export function catenaryParameter(spanM: number, sagM: number): number {
  if (!(spanM > 0) || !(sagM > 0)) return Infinity;
  // Parabolic seed: sag ≈ D^2 / (8a).
  let a = (spanM * spanM) / (8 * sagM);
  if (!Number.isFinite(a) || a <= 0) return Infinity;
  for (let i = 0; i < 16; i++) {
    const u = spanM / (2 * a);
    const ch = Math.cosh(u);
    const sh = Math.sinh(u);
    const f = a * (ch - 1) - sagM;
    const fp = ch - 1 - u * sh;
    if (Math.abs(f) < 1e-6 * Math.max(1, sagM)) return a;
    if (!Number.isFinite(fp) || Math.abs(fp) < 1e-12) break;
    const next = a - f / fp;
    if (!Number.isFinite(next) || next <= 0) break;
    a = next;
  }
  return a;
}

/** Meters below the chord at fraction `t` (0 at the attachments, `sagM` at midspan). */
export function catenaryDrop(spanM: number, sagM: number, t: number): number {
  if (!(sagM > 0) || !(spanM > 0)) return 0;
  const clamped = Math.min(1, Math.max(0, t));
  const a = catenaryParameter(spanM, sagM);
  if (!Number.isFinite(a)) return 0;
  const x = (clamped - 0.5) * spanM;
  const half = spanM / 2;
  const num = Math.cosh(x / a) - Math.cosh(half / a);
  const den = 1 - Math.cosh(half / a);
  if (!Number.isFinite(num) || !Number.isFinite(den) || den === 0) return 0;
  return sagM * (num / den);
}

export type SpanSample = {
  /** 0 at the first attachment, 1 at the second. */
  t: number;
  /** Terrain elevation at this sample, meters. */
  ground: number;
};

/**
 * Absolute elevations for one conductor.
 * Ground is sampled at the two attachments only. The catenary hangs under that
 * chord. A ridge between the towers does not pull the wire into a drape.
 * Clearance is measured against the same endpoint chord, not against each bump.
 */
export function spanElevations(opts: {
  samples: SpanSample[];
  /** Attachment height above ground at t=0, meters. */
  h1: number;
  /** Attachment height above ground at t=1, meters. */
  h2: number;
  spanM: number;
  sagM: number;
  clearanceM: number;
}): number[] {
  const { samples, h1, h2, spanM, sagM, clearanceM } = opts;
  if (!samples.length) return [];
  const g0 = samples[0].ground;
  const g1 = samples[samples.length - 1].ground;
  const z0 = g0 + h1;
  const z1 = g1 + h2;
  return samples.map((sample) => {
    const t = sample.t;
    const groundChord = g0 + (g1 - g0) * t;
    const wire = z0 + (z1 - z0) * t - catenaryDrop(spanM, sagM, t);
    return Math.max(wire, groundChord + clearanceM);
  });
}
