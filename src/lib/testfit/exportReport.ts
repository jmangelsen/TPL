import type { SavedSite } from './storage';
import type { SiteReport } from './report';
import { sampleSpec } from './spec';

function download(filename: string, mime: string, body: string) {
  const blob = new Blob([body], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

function csvCell(value: unknown): string {
  const text = value == null ? '' : String(value);
  if (/[",\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

export function reportToRow(report: SiteReport): Record<string, string | number> {
  const sub = report.substations[0];
  const line = report.lines[0];
  const plant = report.plants[0];
  const dc = report.dataCenters[0];
  return {
    label: report.spec.label,
    lng: report.center[0],
    lat: report.center[1],
    rotationDeg: report.rotationDeg,
    itMw: report.spec.itMw,
    pue: report.spec.pue,
    gridMw: report.gridMw,
    acres: report.spec.acres,
    redundancy: report.spec.redundancy,
    airCooled: report.spec.airCooled ? 'yes' : 'no',
    waterGalPerDay: report.spec.waterGalPerDay,
    archetype: report.spec.archetypeId ?? '',
    density: report.spec.densityId ?? '',
    cooling: report.spec.coolingId ?? '',
    phases: report.spec.outputs?.phases ?? '',
    itMwPerPhase: report.spec.outputs?.itMwPerPhase ?? '',
    wueGalPerKwh: report.spec.outputs?.wueGalPerKwh ?? '',
    buildingSqft: report.spec.outputs?.buildingSqft ?? '',
    landAcres: report.spec.outputs?.landAcres ?? report.spec.acres,
    substationMva: report.spec.outputs?.substationMva ?? '',
    substationKv: report.spec.outputs?.selectedKv ?? '',
    adequateKv: report.spec.outputs?.adequateKv ?? '',
    gensetCount: report.spec.outputs?.gensetCount ?? '',
    gensetUnitMw: report.spec.outputs?.gensetUnitMw ?? '',
    climate: report.spec.climateLabel ?? '',
    blocked: report.spec.blocked ? 'yes' : 'no',
    fitMaxGridMw: report.fit?.maxGridMw ?? '',
    fitLimit: report.fit?.limitingFactor ?? '',
    nearestSubstation: sub?.name ?? '',
    nearestSubstationMi: sub?.miles ?? '',
    nearestSubstationKv: sub?.voltageKv ?? '',
    nearestLineKv: line?.voltageKv ?? '',
    nearestLineMi: line?.miles ?? '',
    nearestLineOwner: line?.owner ?? '',
    screen: report.screen.pass ? 'inside screen' : report.screen.skipped ? 'not screened' : 'outside screen',
    screenMinKv: report.screen.minKv,
    screenWithinMiles: report.screen.withinMiles,
    secondFeed: report.screen.secondFeed,
    secondFeedBy: report.screen.secondFeedBy,
    nearestPlant: plant?.name ?? '',
    nearestPlantMw: plant?.capacityMw ?? '',
    nearestPlantFuel: plant?.fuel ?? '',
    nearestPlantMi: plant?.miles ?? '',
    nearestDataCenter: dc?.name ?? '',
    nearestDataCenterMi: dc?.miles ?? '',
    nearestDataCenterPower: dc?.profilePower ?? '',
    nearestDataCenterStatus: dc?.profileStatus ?? '',
    dataAsOf: report.dataAsOf.built ?? '',
    generatedAt: report.generatedAt,
    disclaimer: report.screen.disclaimer,
  };
}

export function exportReportsJson(reports: SiteReport[], filename: string) {
  download(filename, 'application/json', JSON.stringify(reports, null, 2));
}

export function exportReportsCsv(reports: SiteReport[], filename: string) {
  const rows = reports.map(reportToRow);
  const headers = rows.length ? Object.keys(rows[0]) : Object.keys(reportToRow({
    generatedAt: '',
    dataAsOf: { built: null, label: '', note: '' },
    spec: sampleSpec(),
    fit: null,
    center: [0, 0],
    rotationDeg: 0,
    gridMw: 0,
    substations: [],
    lines: [],
    bands: [],
    plants: [],
    dataCenters: [],
    screen: {
      disclaimer: 'Screening estimate, not an interconnection study.',
      gridMw: 0, minKv: 0, withinMiles: 0, pass: false, skipped: true,
      headline: '', detail: '', nearestQualifyingMiles: null,
      redundancy: 'N', secondFeed: 'skipped', secondFeedCount: 0, secondFeedBy: 'neither',
    },
    redundancyNote: '',
    lineSource: 'none',
    subSource: 'none',
    highlight: { sub: null, subObjectId: null, nearestLine: null, nearestObjectId: null, qualifyingLine: null, qualifyingObjectId: null },
  }));
  const body = [
    headers.join(','),
    ...rows.map((row) => headers.map((key) => csvCell(row[key])).join(',')),
  ].join('\n');
  download(filename, 'text/csv', body);
}

export function exportSavedJson(sites: SavedSite[]) {
  exportReportsJson(sites.map((site) => site.report), 'tpl-test-fit-sites.json');
}

export function exportSavedCsv(sites: SavedSite[]) {
  exportReportsCsv(sites.map((site) => site.report), 'tpl-test-fit-sites.csv');
}
