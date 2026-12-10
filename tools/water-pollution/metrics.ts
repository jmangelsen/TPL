/**
 * Pure metric helpers for the watershed-pollution snapshot.
 * Shares are 0–1. A missing input stays null and is never treated as zero:
 * "no samples" is not "none above the screen".
 */

export const DRAFT_INDEX_LABEL = 'TPL draft index, weights pending review';

/** Placeholder weights from the Phase 2 spec. Not an EPA method. */
export const DRAFT_WEIGHTS = {
  impairment: 0.5,
  measuredExceedance: 0.25,
  violationFacilities: 0.25,
} as const;

/** Minimum screened samples before a HUC gets a measured-exceedance share. */
export const MIN_WQP_SAMPLES = 5;

/** EPA national primary drinking-water MCL for nitrate, 40 CFR 141.62, mg/L as N. */
export const NITRATE_MCL_MG_L_AS_N = 10;

/**
 * EPA 2012 recreational water-quality criteria geometric-mean value for E. coli
 * (EPA 820-F-12-058), cfu or MPN per 100 mL. Applied here to single samples as a
 * screen, not as a beach-advisory or compliance determination.
 */
export const ECOLI_SCREEN_PER_100ML = 126;

/** USGS parameter codes stored as nitrate-as-NO3 rather than as N. */
const NITRATE_AS_NO3_PCODES = new Set(['00620', '71851']);

/** Molecular weight NO3 / N. */
const NO3_PER_N = 62.0049 / 14.0067;

export function draftIndex(
  impairmentShare: number | null,
  measuredExceedanceShare: number | null,
  violationFacilityShare: number | null,
): number | null {
  if (impairmentShare == null || measuredExceedanceShare == null || violationFacilityShare == null) return null;
  const v =
    DRAFT_WEIGHTS.impairment * impairmentShare +
    DRAFT_WEIGHTS.measuredExceedance * measuredExceedanceShare +
    DRAFT_WEIGHTS.violationFacilities * violationFacilityShare;
  if (!Number.isFinite(v)) return null;
  return round4(clamp01(v));
}

export function share(part: number, whole: number): number | null {
  if (!Number.isFinite(part) || !Number.isFinite(whole) || whole <= 0) return null;
  return round4(clamp01(part / whole));
}

export interface NitrateReading {
  /** Milligrams per litre as nitrogen, after any NO3 conversion. */
  asN: number;
  /** True when the record had no USGS parameter code and was not converted. */
  assumedAsN: boolean;
  exceeds: boolean;
}

/**
 * Interpret one WQP nitrate result. Returns null when the row should be
 * dropped (non-numeric, wrong unit, not a water concentration).
 */
export function interpretNitrate(valueRaw: string, unitRaw: string, pcodeRaw: string): NitrateReading | null {
  const value = parseMeasure(valueRaw);
  if (value == null || value < 0) return null;
  const unit = normUnit(unitRaw);
  const pcode = normPcode(pcodeRaw);
  let mg = value;
  if (unit === 'ug/l' || unit === 'µg/l' || unit === 'ug/lasn' || unit === 'ug/lasnitrogen') mg = value / 1000;
  else if (unit === 'ppm' || unit === 'mg/l' || unit.startsWith('mg/l')) mg = value;
  else return null;

  const asNo3 = NITRATE_AS_NO3_PCODES.has(pcode) || unit.includes('asno3') || unit.includes('no3');
  const asN = asNo3 ? mg / NO3_PER_N : mg;
  const assumedAsN = !asNo3 && !pcode && !unit.includes('asn');
  return { asN, assumedAsN, exceeds: asN > NITRATE_MCL_MG_L_AS_N };
}

export function interpretEcoli(valueRaw: string, unitRaw: string): { exceeds: boolean } | null {
  const value = parseMeasure(valueRaw);
  if (value == null || value < 0) return null;
  const unit = normUnit(unitRaw);
  if (!unit.includes('100ml')) return null;
  return { exceeds: value > ECOLI_SCREEN_PER_100ML };
}

/**
 * The portal's narrow-result file has no sample-media column, so the station
 * type is the screen. Wells, sewers, and sewage facilities stay out. Springs
 * and recognized surface-water types stay in.
 */
export function isSurfaceStation(typeRaw: string): boolean {
  const t = String(typeRaw || '').trim().toLowerCase();
  if (!t) return false;
  if (/well|facility|ground water|groundwater|landfill|sewer|waste|pipe|borehole|soil|sediment|atmosphere|cave|mine/.test(t)) return false;
  return /river|stream|lake|reservoir|estuary|ocean|spring|canal|pond|wetland|beach|channel|impoundment|surface|bay|harbor|harbour|lagoon|creek/.test(t);
}

export function isActualResult(valueTypeRaw: string): boolean {
  const t = (valueTypeRaw || '').trim().toLowerCase();
  return t === '' || t === 'actual';
}

function parseMeasure(raw: string): number | null {
  if (raw == null) return null;
  const s = String(raw).trim().replace(/,/g, '');
  if (!s || s === '*' || /[<>]/.test(s) || /[a-df-z]/i.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function normUnit(raw: string): string {
  return String(raw || '')
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/μ/g, 'u')
    .replace('milligramsperliter', 'mg/l')
    .replace('microgramsperliter', 'ug/l');
}

function normPcode(raw: string): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  return /^\d+$/.test(s) ? s.padStart(5, '0') : s;
}

function clamp01(n: number): number {
  return Math.min(1, Math.max(0, n));
}

export function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

export function selfCheckMetrics(): void {
  const plain = interpretNitrate('13.5', 'mg/L', '');
  if (!plain?.exceeds || !plain.assumedAsN) throw new Error('nitrate assumed-as-N screen failed');
  const asNo3Under = interpretNitrate('20', 'mg/L', '00620');
  if (!asNo3Under || asNo3Under.exceeds) throw new Error('nitrate-as-NO3 under MCL should not exceed');
  const asNo3Over = interpretNitrate('50', 'mg/L', '00620');
  if (!asNo3Over?.exceeds) throw new Error('nitrate-as-NO3 over MCL should exceed');
  if (interpretNitrate('5', 'mg/kg', '')) throw new Error('nitrate mg/kg should be dropped');
  const eco = interpretEcoli('200', '#/100 mL');
  if (!eco?.exceeds) throw new Error('e. coli screen failed');
  if (interpretEcoli('50', '#/100 mL')?.exceeds) throw new Error('e. coli under screen should not exceed');
  if (interpretEcoli('10', 'mg/L')) throw new Error('e. coli wrong unit should be dropped');
  if (!isSurfaceStation('River/Stream')) throw new Error('stream station should count');
  if (!isSurfaceStation('BEACH Program Site-Ocean')) throw new Error('beach station should count');
  if (isSurfaceStation('Well')) throw new Error('well should drop');
  if (isSurfaceStation('Facility Municipal Sewage (POTW)')) throw new Error('POTW should drop');
  if (isSurfaceStation('Storm Sewer')) throw new Error('storm sewer should drop');
  if (isSurfaceStation('')) throw new Error('blank station type should drop');
  const idx = draftIndex(0.5, 0.2, 0.4);
  if (idx !== 0.4) throw new Error(`draft index expected 0.4, got ${idx}`);
  if (draftIndex(0.5, null, 0.4) !== null) throw new Error('missing component must not become zero');
  if (share(0, 10) !== 0) throw new Error('zero impaired of assessed records is a real zero');
  if (share(1, 0) !== null) throw new Error('empty denominator must be null');
}
