/**
 * Grid-stress levels for a balancing authority.
 * The cut-points are TPL's, not an EIA standard and not an ISO's.
 *
 * normal     — under 90% of the prior-year (trailing 365-day) peak, and no ISO notice
 * tight      — 90% up to (not including) 97%, or an ISO advisory / watch
 * emergency  — 97% or more, or any ISO-declared emergency (the ISO notice wins)
 * unknown    — demand or peak missing, or the ISO notice could not be checked
 *
 * A demand of 0 or null is missing data, not a real zero and not a calm grid.
 */

export type StressLevel = "normal" | "tight" | "emergency" | "unknown";

/** none = the ISO feed was read and it is not an advisory or emergency. */
export type IsoNotice = "none" | "advisory" | "emergency" | "unknown";

export const TPL_PEAK_TIGHT = 0.9;
export const TPL_PEAK_EMERGENCY = 0.97;
/** Demand this far under the same-hour median counts as a served-load drop. TPL's rule. */
export const TPL_SERVED_LOAD_DROP_RATIO = 0.8;

export const TPL_THRESHOLD_NOTE =
  "TPL thresholds (TPL's own, not an EIA or ISO standard): normal is under 90% of the balancing authority's prior-year peak (the max hourly demand over the trailing 365 days, excluding the current hour); tight is from 90% up to 97%, or an ISO advisory or watch; emergency is 97% or higher, or any ISO-declared emergency. An ISO emergency overrides the peak ratio. Zero or missing demand is no data, not a healthy grid. The served-load-drop flag is on only when demand is below 80% of the same-hour median of the prior 14 days and a cold or heat alert overlaps the area. That 80% cut is TPL's too.";

export interface StressInput {
  demandMw: number | null;
  /** Trailing 365-day peak, excluding the current hour. Null when that history is not loaded. */
  priorYearPeakMw: number | null;
  iso: IsoNotice;
}

export interface StressResult {
  level: StressLevel;
  /** Null when demand or the prior-year peak is missing. Never 0 as a stand-in for missing. */
  pctOfPeak: number | null;
}

function cleanPositive(value: number | null | undefined): number | null {
  if (value == null || !Number.isFinite(value) || value <= 0) return null;
  return value;
}

export function pctOfPriorYearPeak(demandMw: number | null, priorYearPeakMw: number | null): number | null {
  const demand = cleanPositive(demandMw);
  const peak = cleanPositive(priorYearPeakMw);
  if (demand == null || peak == null) return null;
  return demand / peak;
}

export function classifyStress(input: StressInput): StressResult {
  const pct = pctOfPriorYearPeak(input.demandMw, input.priorYearPeakMw);
  if (input.iso === "emergency") return { level: "emergency", pctOfPeak: pct };
  if (pct == null) {
    if (input.iso === "advisory") return { level: "tight", pctOfPeak: null };
    return { level: "unknown", pctOfPeak: null };
  }
  if (pct >= TPL_PEAK_EMERGENCY) return { level: "emergency", pctOfPeak: pct };
  if (pct >= TPL_PEAK_TIGHT || input.iso === "advisory") return { level: "tight", pctOfPeak: pct };
  // A normal share of peak still is not "normal" if we could not read the ISO notice.
  if (input.iso === "unknown") return { level: "unknown", pctOfPeak: pct };
  return { level: "normal", pctOfPeak: pct };
}

export interface ServedLoadDropInput {
  demandMw: number | null;
  /** Same-hour median of the prior 14 days. Null when that window was not loaded. */
  sameHourMedianMw: number | null;
  /** Null when the alert feed itself is missing. False when the feed was read and nothing overlaps. */
  heatOrColdAlert: boolean | null;
}

/**
 * True only for the shed-shaped case: demand well below the recent same-hour median
 * while a cold or heat alert is active. Null means the flag cannot be evaluated.
 */
export function servedLoadDrop(input: ServedLoadDropInput): boolean | null {
  const demand = cleanPositive(input.demandMw);
  const median = cleanPositive(input.sameHourMedianMw);
  if (demand == null || median == null || input.heatOrColdAlert == null) return null;
  return demand < median * TPL_SERVED_LOAD_DROP_RATIO && input.heatOrColdAlert;
}

/** SEC and SPA produce extreme ratios in the EIA-930 history and stay out of rankings. */
export const RANKING_EXCLUDED_BA = new Set(["SEC", "SPA"]);
