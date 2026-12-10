import type { InspectedFeature } from '../InfoCard';

export const WATERSHED_DISCLAIMER =
  'Snapshot of public EPA and USGS records, not a live feed. Impairment share is the share of ATTAINS assessment-unit records indexed to this watershed that are flagged impaired — not a catchment-area percent, and not a health or legal finding. ECHO flags are the agency’s status fields on the extract date. Sample counts are screens against cited benchmarks, not compliance results.';

const DRAFT_LABEL = 'TPL draft index, weights pending review';
const FORMULA = '0.5 × impairment share + 0.25 × measured exceedance share + 0.25 × violation facility share';

type Props = Record<string, any>;

function pct(n: number): string {
  return `${(Number(n) * 100).toFixed(1)}%`;
}

function causes(p: Props): { name: string; n: number }[] {
  return [1, 2, 3]
    .map((i) => ({ name: String(p[`cause_${i}`] || ''), n: Number(p[`cause_${i}_n`] || 0) }))
    .filter((c) => c.name && c.n > 0);
}

function indexRows(p: Props) {
  const imp = p.has_impairment ? pct(p.impairment_share) : 'No assessed records in this snapshot';
  const measured = p.has_wqp
    ? pct(p.wqp_share)
    : Number(p.wqp_samples) > 0
      ? `${p.wqp_samples} screened samples — fewer than 5, not used in the index`
      : 'No nitrate or E. coli samples in this snapshot';
  const viol = p.has_viol_share ? pct(p.violation_share) : 'No active permits assigned to this watershed';
  return [
    { label: 'Impairment share', value: imp, hint: 'Impaired ATTAINS records ÷ assessed records in this HUC8. Not a catchment-area percent.' },
    { label: 'Measured exceedance', value: measured, hint: 'Nitrate above 10 mg/L as N and E. coli above 126 per 100 mL, pooled. See the sample section for n.' },
    { label: 'Violation facility share', value: viol, hint: 'Active NPDES permits with an ECHO current-violation flag ÷ active permits assigned to this HUC8.' },
    {
      label: 'Draft index',
      value: p.has_index ? `${(Number(p.draft_index) * 100).toFixed(1)} / 100` : 'Not computed — a component has no data',
      hint: FORMULA,
    },
  ];
}

export function buildWatershedCard(
  p: Props,
  base: { lngLat: [number, number]; screenPoint: { x: number; y: number }; pinned: boolean },
  extra: {
    children?: [string, number, number][];
    dischargers?: Props[];
    dischargersLoaded?: boolean;
    generatedAt?: string;
  },
): InspectedFeature {
  const huc = String(p.huc8 || '');
  const causeList = causes(p);
  const kids = extra.children || [];
  const shownKids = kids.slice(0, 5);
  const loaded = extra.dischargersLoaded !== false;
  const dischargers = loaded ? (extra.dischargers || []) : [];
  const shownD = dischargers.slice(0, 6);
  return {
    kind: 'watershed',
    id: `huc8-${huc}`,
    title: p.name || `HUC8 ${huc}`,
    metrics: [],
    ...base,
    properties: p,
    accent: '#3ecfb8',
    headline: `HUC8 ${huc}${p.states ? ` · ${p.states}` : ''}`,
    tag: p.has_impairment
      ? { label: `${pct(p.impairment_share)} of assessed records impaired`, color: '#3ecfb8' }
      : { label: 'No ATTAINS assessment records', color: '#4e5458' },
    rows: [
      { label: 'HUC8', value: huc },
      { label: 'Impaired assessment units', value: String(p.impaired_aus ?? 0), hint: 'Distinct ATTAINS assessment units flagged impaired and indexed to a HUC12 in this watershed.' },
      { label: 'Assessed assessment units', value: String(p.assessed_aus ?? 0) },
      { label: 'Impaired records', value: `${p.impaired_records ?? 0} of ${p.assessed_records ?? 0}`, hint: 'Assessment-unit records on the HUC12 crosswalk. A unit that crosses HUC12s is counted in each.' },
      { label: 'HUC12s with an impaired record', value: `${p.huc12_impaired ?? 0} of ${p.huc12_count ?? 0}` },
    ],
    badges: [
      { label: "EPA How's My Waterway", href: `https://mywaterway.epa.gov/community/${huc}/overview` },
      { label: 'ATTAINS', href: 'https://www.epa.gov/waterdata/attains' },
      { label: 'ECHO', href: 'https://echo.epa.gov/' },
      { label: 'Water Quality Portal', href: 'https://www.waterqualitydata.us/' },
    ],
    sections: [
      {
        title: 'Top causes · ATTAINS',
        items: causeList.map((c) => ({
          name: c.name,
          value: String(c.n),
          sub: 'impaired assessment units listing this cause (causes overlap)',
        })),
        note: causeList.length ? 'Cause names are EPA parameter groups. Counts are not mutually exclusive.' : 'No cause rows joined to impaired assessment units in this watershed.',
      },
      {
        title: DRAFT_LABEL,
        rows: indexRows(p),
        note: `${FORMULA}. Placeholder weights, not an EPA method. The index is left blank when any component is missing.`,
      },
      {
        title: 'Screened samples · Water Quality Portal',
        rows: [
          { label: 'Nitrate samples', value: `${p.wqp_nitrate_exceed ?? 0} above 10 mg/L as N, of ${p.wqp_nitrate_n ?? 0}`, hint: 'EPA drinking-water MCL, 40 CFR 141.62, used as a screen. Not a drinking-water compliance result.' },
          { label: 'E. coli samples', value: `${p.wqp_ecoli_exceed ?? 0} above 126 per 100 mL, of ${p.wqp_ecoli_n ?? 0}`, hint: 'EPA 2012 recreational geometric-mean value (EPA 820-F-12-058), applied to single samples as a screen.' },
          { label: 'Window', value: 'Activity start on or after 2023-12-10' },
        ],
        note: 'The portal narrow-result file has no sample-media column. Wells, sewage facilities, and storm sewers are excluded by station type; streams, lakes, beaches, and springs stay in. Nitrate without a USGS parameter code is compared as published mg/L and is not converted from nitrate-as-NO3. Phosphorus is omitted: there is no single national numeric criterion.',
      },
      {
        title: 'Violating dischargers · ECHO',
        rows: [
          { label: 'Active permits in this HUC8', value: String(p.echo_facilities ?? 0), hint: 'Effective, admin-continued, or expired NPDES permits with coordinates inside the generalized watershed.' },
          { label: 'With a current-violation flag', value: String(p.echo_violations ?? 0) },
        ],
        items: shownD.map((d) => ({
          name: d.name || d.permit,
          value: [d.city, d.state].filter(Boolean).join(', '),
          sub: [d.permit, d.snc || d.cwa_status || (d.current_viol === 'Yes' ? 'Current violation flag' : '')].filter(Boolean).join(' · '),
        })),
        more: Math.max(0, dischargers.length - shownD.length),
        note: !loaded
          ? 'The count is on the watershed snapshot. Permit names load when the ECHO violations layer is turned on.'
          : shownD.length
            ? 'ECHO current-status fields on the extract date. Not a health or enforcement conclusion. Open a point for the permit link.'
            : 'No permit assigned to this watershed had an ECHO current-violation flag. Terminated permits and facilities that missed the generalized boundary are not in this count.',
      },
      {
        title: 'HUC12 records inside this HUC8',
        items: shownKids.map(([id, assessed, impaired]) => ({
          name: id,
          value: `${impaired} impaired`,
          sub: `${assessed} assessed records`,
        })),
        more: Math.max(0, kids.length - shownKids.length),
        note: kids.length ? "HUC12 names are on the How's My Waterway page for that code." : 'No HUC12 crosswalk rows in this snapshot.',
      },
    ],
    explainer: `${WATERSHED_DISCLAIMER}${extra.generatedAt ? ` Snapshot generated ${extra.generatedAt}.` : ''}`,
  };
}

export function buildDischargerCard(
  p: Props,
  base: { lngLat: [number, number]; screenPoint: { x: number; y: number }; pinned: boolean },
  huc: Props | null,
  generatedAt?: string,
): InspectedFeature {
  const permit = String(p.permit || '');
  const huc8 = String(p.huc8 || '');
  return {
    kind: 'watershed',
    id: `echo-${permit}`,
    title: p.name || permit,
    metrics: [],
    ...base,
    properties: p,
    accent: '#F2B134',
    headline: `NPDES ${permit}`,
    tag: { label: 'ECHO current-violation flag', color: '#F2B134' },
    rows: [
      { label: 'City', value: [p.city, p.state].filter(Boolean).join(', ') || null },
      { label: 'Permit status', value: p.permit_status || null },
      { label: 'Current violation flag', value: p.current_viol || null },
      { label: 'Significant noncompliance', value: p.snc || null },
      { label: 'CWA status', value: p.cwa_status || null },
      { label: 'HUC8', value: huc8 ? `${huc8}${p.huc_name ? ` · ${p.huc_name}` : ''}` : 'Not assigned to a HUC8' },
    ],
    badges: [
      { label: 'ECHO permit search', href: `https://echo.epa.gov/facilities/facility-search/results?p_pid=${encodeURIComponent(permit)}` },
      ...(huc8 ? [{ label: "How's My Waterway", href: `https://mywaterway.epa.gov/community/${huc8}/overview` }] : []),
    ],
    sections: huc ? [{
      title: huc.name ? `${huc.name}` : `HUC8 ${huc8}`,
      rows: indexRows(huc),
      note: `${DRAFT_LABEL}. ${FORMULA}.`,
    }] : [],
    explainer: `ECHO status as published on the NPDES outfalls extract. Not a real-time feed and not a health or legal conclusion.${generatedAt ? ` Snapshot generated ${generatedAt}.` : ''}`,
  };
}
