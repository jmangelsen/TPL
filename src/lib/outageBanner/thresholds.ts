/**
 * Major-event rules for the public-map outage banner.
 * One place to change the cutoffs. These are TPL display thresholds, not a
 * utility's own definition of an emergency.
 */
export const OUTAGE_BANNER_THRESHOLDS = {
  /** Customers out in one utility, or summed across one state. */
  customersOutAbsolute: 50_000,
  /** Share of that utility's customers_served. Not applied to a state total. */
  customersOutFraction: 0.01,
  /** NWS severities that can qualify, after a high-voltage intersection test. */
  nwsSeverities: ['extreme', 'severe'] as const,
  /** A qualifying NWS alert has to intersect a line at or above this kV. */
  nwsHighVoltageKv: 115,
  /** Any PSPS feature is a major event, including "under consideration". */
  pspsIsMajor: true,
  /** BA / ISO stress severities that open the banner. */
  baEmergencySeverities: ['emergency'] as const,
  /**
   * Used only when a stress record has no severity and does publish a
   * trailing-peak ratio. Matches the live-feed spec's emergency line.
   */
  baEmergencyPctOfPeak: 0.97,
  /** Older than this, the banner says stale. Applies to every banner event. */
  staleAfterMs: 30 * 60 * 1000,
  /** How often the client asks /api/live/snapshot. */
  pollMs: 60_000,
  /**
   * Higher rank wins the strip. Customer counts add a small boost inside the
   * outage band so a 50k event stays below a grid emergency.
   */
  rank: {
    psps: 500,
    baEmergency: 400,
    nwsExtreme: 320,
    outage: 240,
    nwsSevere: 180,
  },
  outageRankBoostCap: 40,
} as const;

export type BannerKind = 'outage' | 'psps' | 'nws' | 'stress';
