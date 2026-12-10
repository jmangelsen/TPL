/**
 * Rough voltage screen for a candidate load.
 * These bands are a desk check for whether a nearby line is in a plausible class.
 * They are not an interconnection, deliverability, or contingency study.
 */
export const SCREEN_DISCLAIMER = 'Screening estimate, not an interconnection study.';

export interface ScreenRule {
  maxGridMw: number;
  minKv: number;
  withinMiles: number;
}

export const SCREEN_RULES: ScreenRule[] = [
  { maxGridMw: 25, minKv: 69, withinMiles: 8 },
  { maxGridMw: 80, minKv: 115, withinMiles: 12 },
  { maxGridMw: 200, minKv: 230, withinMiles: 15 },
  { maxGridMw: 500, minKv: 345, withinMiles: 20 },
  { maxGridMw: Infinity, minKv: 500, withinMiles: 25 },
];

export interface ScreenInputLine {
  miles: number;
  voltageKv: number | null;
}

export interface ScreenResult {
  disclaimer: string;
  gridMw: number;
  minKv: number;
  withinMiles: number;
  pass: boolean;
  skipped: boolean;
  headline: string;
  detail: string;
  nearestQualifyingMiles: number | null;
}

export function ruleForGridMw(gridMw: number): ScreenRule {
  return SCREEN_RULES.find((rule) => gridMw <= rule.maxGridMw) ?? SCREEN_RULES[SCREEN_RULES.length - 1];
}

export function screenLoad(gridMw: number, lines: ScreenInputLine[], hasLineData: boolean): ScreenResult {
  const rule = ruleForGridMw(gridMw);
  const qualifying = lines.filter((line) => line.voltageKv != null && line.voltageKv >= rule.minKv);
  const nearest = qualifying.length
    ? qualifying.reduce((best, line) => (line.miles < best.miles ? line : best))
    : null;
  const nearestMiles = nearest ? Math.round(nearest.miles * 10) / 10 : null;
  const base = {
    disclaimer: SCREEN_DISCLAIMER,
    gridMw,
    minKv: rule.minKv,
    withinMiles: rule.withinMiles,
    nearestQualifyingMiles: nearestMiles,
  };

  if (!hasLineData) {
    return {
      ...base,
      pass: false,
      skipped: true,
      headline: 'No transmission features were available to screen.',
      detail: `The ${rule.minKv} kV / ${rule.withinMiles} mile rule for ${gridMw} MW grid load did not run.`,
    };
  }

  const pass = nearestMiles != null && nearestMiles <= rule.withinMiles;
  return {
    ...base,
    pass,
    skipped: false,
    headline: pass
      ? `A ${rule.minKv} kV or higher line sits inside ${rule.withinMiles} miles.`
      : nearestMiles == null
        ? `No ${rule.minKv} kV or higher line in the searched window.`
        : `Nearest ${rule.minKv} kV or higher line is ${nearestMiles} miles out, past the ${rule.withinMiles} mile screen.`,
    detail: `Grid load ${gridMw} MW is screened against ${rule.minKv} kV or higher within ${rule.withinMiles} miles. Higher voltage counts. Lines with no voltage do not.`,
  };
}
