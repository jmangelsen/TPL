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
  /** HIFLD id. Split pieces of one line share it and count once. */
  id?: string | null;
}

export interface ScreenInputSub {
  miles: number;
  id?: string | null;
}

export type ScreenRedundancy = 'N' | 'N+1' | '2N';
export type SecondFeed = 'not-required' | 'met' | 'missing' | 'skipped';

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
  redundancy: ScreenRedundancy;
  /** N+1 and 2N ask for two distinct lines or two distinct substations inside the window. */
  secondFeed: SecondFeed;
  secondFeedCount: number;
  secondFeedBy: 'lines' | 'substations' | 'neither';
}

export function ruleForGridMw(gridMw: number): ScreenRule {
  return SCREEN_RULES.find((rule) => gridMw <= rule.maxGridMw) ?? SCREEN_RULES[SCREEN_RULES.length - 1];
}

export interface ScreenOptions {
  redundancy?: ScreenRedundancy;
  substations?: ScreenInputSub[];
  hasSubData?: boolean;
}

function distinctIds(rows: { miles: number; id?: string | null }[], maxMiles: number): number {
  const seen = new Set<string>();
  for (const row of rows) {
    if (!(row.miles <= maxMiles) || !row.id) continue;
    seen.add(row.id);
  }
  return seen.size;
}

/**
 * Voltage screen, plus a second-feed screen for N+1 and 2N.
 * A second feed is two distinct lines at or above the rule voltage, or two
 * distinct substations, inside the same mile window. Lines that share an id
 * count once. This does not prove the paths are electrically independent.
 */
export function screenLoad(
  gridMw: number,
  lines: ScreenInputLine[],
  hasLineData: boolean,
  options: ScreenOptions = {},
): ScreenResult {
  const rule = ruleForGridMw(gridMw);
  const redundancy = options.redundancy ?? 'N';
  const needsSecond = redundancy === 'N+1' || redundancy === '2N';
  const qualifying = lines.filter((line) => line.voltageKv != null && line.voltageKv >= rule.minKv);
  const nearest = qualifying.length
    ? qualifying.reduce((best, line) => (line.miles < best.miles ? line : best))
    : null;
  const nearestMiles = nearest ? Math.round(nearest.miles * 10) / 10 : null;
  const lineFeeds = distinctIds(qualifying, rule.withinMiles);
  const hasSubData = options.hasSubData ?? (options.substations?.length ?? 0) > 0;
  const subFeeds = distinctIds(options.substations ?? [], rule.withinMiles);
  const linePair = lineFeeds >= 2;
  const subPair = subFeeds >= 2;
  let secondFeed: SecondFeed = 'not-required';
  let secondFeedBy: ScreenResult['secondFeedBy'] = 'neither';
  let secondFeedCount = 0;
  if (needsSecond) {
    secondFeedCount = Math.max(lineFeeds, subFeeds);
    if (!hasLineData && !hasSubData) {
      secondFeed = 'skipped';
    } else if (linePair) {
      secondFeed = 'met';
      secondFeedBy = 'lines';
      secondFeedCount = lineFeeds;
    } else if (subPair) {
      secondFeed = 'met';
      secondFeedBy = 'substations';
      secondFeedCount = subFeeds;
    } else {
      secondFeed = 'missing';
    }
  }

  const base = {
    disclaimer: SCREEN_DISCLAIMER,
    gridMw,
    minKv: rule.minKv,
    withinMiles: rule.withinMiles,
    nearestQualifyingMiles: nearestMiles,
    redundancy,
    secondFeed,
    secondFeedCount,
    secondFeedBy,
  };
  const voltageDetail = `Grid load ${gridMw} MW is screened against ${rule.minKv} kV or higher within ${rule.withinMiles} miles. Higher voltage counts. Lines with no voltage do not.`;

  if (!hasLineData) {
    return {
      ...base,
      pass: false,
      skipped: true,
      headline: 'No transmission features were available to screen.',
      detail: `The ${rule.minKv} kV / ${rule.withinMiles} mile rule for ${gridMw} MW grid load did not run.`,
    };
  }

  const voltagePass = nearestMiles != null && nearestMiles <= rule.withinMiles;
  const pass = voltagePass && secondFeed !== 'missing' && secondFeed !== 'skipped';
  const voltageHeadline = voltagePass
    ? `A ${rule.minKv} kV or higher line sits inside ${rule.withinMiles} miles.`
    : nearestMiles == null
      ? `No ${rule.minKv} kV or higher line in the searched window.`
      : `Nearest ${rule.minKv} kV or higher line is ${nearestMiles} miles out, past the ${rule.withinMiles} mile screen.`;
  let headline = voltageHeadline;
  if (voltagePass && secondFeed === 'missing') {
    headline = `A ${rule.minKv} kV line is inside ${rule.withinMiles} miles, but ${redundancy} needs a second line or a second substation in that window.`;
  } else if (voltagePass && secondFeed === 'met') {
    const kind = secondFeedBy === 'substations' ? 'substation' : 'line';
    headline = `A ${rule.minKv} kV line is inside ${rule.withinMiles} miles, and a second ${kind} feed is inside that window.`;
  }

  return {
    ...base,
    pass,
    skipped: false,
    headline,
    detail: voltageDetail,
  };
}
