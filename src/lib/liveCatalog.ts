/**
 * Source list for the live grid feeds. Intervals match how often each publisher
 * actually moves; TPL does not describe a slower feed as real-time.
 * Hydro-Québec (CC BY-NC) and MassOutage counts are intentionally absent.
 */

export const USDM_CREDIT =
  "The U.S. Drought Monitor is jointly produced by the National Drought Mitigation Center at the University of Nebraska-Lincoln, the U.S. Department of Agriculture, the National Oceanic and Atmospheric Administration and NASA. [Map/Data] courtesy of NDMC, via https://droughtmonitor.unl.edu.";

export type LiveSourceId =
  | "odin"
  | "xcel"
  | "pge"
  | "nws"
  | "nifc"
  | "psps"
  | "usdm"
  | "eia930"
  | "ercot"
  | "caiso"
  | "ba_areas";

export interface LiveSourceMeta {
  id: LiveSourceId;
  label: string;
  /** How often TPL polls. */
  refreshSeconds: number;
  /** When a successful fetch becomes stale. */
  staleAfterSeconds: number;
  cadenceNote: string;
  attribution: string;
  license: string;
}

const MIN = 60;
const HOUR = 3600;
const DAY = 86400;

export const LIVE_SOURCES: Record<LiveSourceId, LiveSourceMeta> = {
  odin: {
    id: "odin",
    label: "DOE ODIN outages",
    refreshSeconds: 5 * MIN,
    staleAfterSeconds: 30 * MIN,
    cadenceNote: "ODIN is polled about every 5 minutes. As of 2026-12-15 the public host odin.ornl.gov returns HTTP 404 for /, /odi, /odi/map?scale=NATIVE, /odi/map?scale=COUNTY, and /v3/api-docs, so this feed is down at the source. No key is required and none is stored.",
    attribution: "Outages: U.S. Department of Energy / Oak Ridge National Laboratory ODIN.",
    license: "DOE public data. The ODIN developer-guide reuse wording was not confirmed.",
  },
  xcel: {
    id: "xcel",
    label: "Xcel Energy outages",
    refreshSeconds: 5 * MIN,
    staleAfterSeconds: 30 * MIN,
    cadenceNote: "Xcel's outage service updates about every 5 minutes. TPL polls on that interval.",
    attribution: "Outages: Xcel Energy / Public Service Company of Colorado outage map (ArcGIS).",
    license: "Utility-site terms. Not independently verified.",
  },
  pge: {
    id: "pge",
    label: "PG&E outages",
    refreshSeconds: 5 * MIN,
    staleAfterSeconds: 30 * MIN,
    cadenceNote: "PG&E's outage service updates within minutes. TPL polls about every 5 minutes.",
    attribution: "Outages: Pacific Gas and Electric outage map (ArcGIS).",
    license: "PG&E terms page returned 404 when checked. Terms unverified.",
  },
  nws: {
    id: "nws",
    label: "NWS active alerts",
    refreshSeconds: 5 * MIN,
    staleAfterSeconds: 30 * MIN,
    cadenceNote: "NWS active alerts are a CAP feed. TPL polls about every 5 minutes. This is not an NWS product and does not imply NWS endorsement.",
    attribution: "Alerts: National Weather Service.",
    license: "U.S. government public domain. Do not claim the alerts as TPL's own.",
  },
  nifc: {
    id: "nifc",
    label: "NIFC fire perimeters",
    refreshSeconds: HOUR,
    staleAfterSeconds: 36 * HOUR,
    cadenceNote: "NIFC current wildfire perimeters are a daily product. TPL refreshes about every 60 minutes.",
    attribution: "Wildfire perimeters: National Interagency Fire Center, WFIGS current perimeters.",
    license: "U.S. federal interagency data. NIFC states the perimeters are not legal documents and are provided without warranty.",
  },
  psps: {
    id: "psps",
    label: "PSPS areas",
    refreshSeconds: 10 * MIN,
    staleAfterSeconds: 30 * MIN,
    cadenceNote: "PG&E, SCE, and Xcel PSPS layers update within minutes. TPL polls about every 10 minutes. An empty layer means no active event. A failed fetch is no data, not zero.",
    attribution: "Public Safety Power Shutoff areas: PG&E, Southern California Edison, and Xcel Energy.",
    license: "Utility terms unverified (PG&E's terms page returned 404).",
  },
  usdm: {
    id: "usdm",
    label: "US Drought Monitor",
    refreshSeconds: 12 * HOUR,
    staleAfterSeconds: 8 * DAY,
    cadenceNote: "The U.S. Drought Monitor is a weekly map, released on Thursdays. TPL refreshes its copy about every 12 hours. It is not a live weather feed.",
    attribution: USDM_CREDIT,
    license: "USDM authorizes third-party use, including commercial use, when the credit line above is shown. The IEM GeoJSON mirror is public domain.",
  },
  eia930: {
    id: "eia930",
    label: "EIA-930 demand",
    refreshSeconds: HOUR,
    staleAfterSeconds: 3 * HOUR,
    cadenceNote: "EIA-930 demand is hourly. TPL polls about every 60 minutes, and only when EIA_API_KEY is set. Without that key the feed is skipped.",
    attribution: "Hourly demand: U.S. Energy Information Administration, EIA-930.",
    license: "EIA data is public domain. API use requires crediting EIA and must not imply EIA endorsement.",
  },
  ercot: {
    id: "ercot",
    label: "ERCOT grid condition",
    refreshSeconds: 5 * MIN,
    staleAfterSeconds: 30 * MIN,
    cadenceNote: "ERCOT's condition dashboard updates every few minutes. TPL polls about every 5 minutes, so this is not a 10-second view.",
    attribution: "Grid condition: ERCOT daily PRC dashboard.",
    license: "ERCOT site terms. Attribute ERCOT.",
  },
  caiso: {
    id: "caiso",
    label: "CAISO grid status",
    refreshSeconds: 10 * MIN,
    staleAfterSeconds: 30 * MIN,
    cadenceNote: "CAISO Today's Outlook updates within minutes. TPL polls about every 10 minutes.",
    attribution: "Grid status: California ISO Today's Outlook.",
    license: "CAISO site terms. Attribute CAISO.",
  },
  ba_areas: {
    id: "ba_areas",
    label: "Balancing authority areas",
    refreshSeconds: DAY,
    staleAfterSeconds: 14 * DAY,
    cadenceNote: "HIFLD balancing-authority areas are reference boundaries. TPL refreshes them about once a day. They are not a live outage feed.",
    attribution: "Balancing authority areas: HIFLD Control Areas (U.S. DHS).",
    license: "Public HIFLD data.",
  },
};

export const NO_DATA = "no data";

export const OUTAGE_COVERAGE_NOTE =
  "Only utilities with a live feed are drawn. Blank counties are no data, not zero outages. Where ODIN and a utility feed both cover a utility, the utility feed is kept.";
