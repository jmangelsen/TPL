import type { LineString, MultiLineString } from 'geojson';
import type { DataAsOf } from './asOf';
import type { LonLat } from './footprint';
import type { NearbyDc, NearbyLine, NearbyPlant, NearbySub, PlantRow, DcRow, RawFeature } from './nearest';
import { nearestDataCenters, nearestPlants, nearestSubstations, rankLines } from './nearest';
import { screenLoad, type ScreenResult } from './screen';
import type { FitEstimate } from './engine';
import { REDUNDANCY_SCREEN_LABEL } from './assumptions';
import { formatMw, gridMw, type BuildingSpec } from './spec';

export interface LineBand {
  minKv: number;
  line: NearbyLine | null;
}

export interface MapHighlight {
  sub: LonLat | null;
  subObjectId: string | null;
  nearestLine: LineString | MultiLineString | null;
  nearestObjectId: string | null;
  qualifyingLine: LineString | MultiLineString | null;
  qualifyingObjectId: string | null;
}

export interface SiteReport {
  generatedAt: string;
  dataAsOf: DataAsOf;
  spec: BuildingSpec;
  center: LonLat;
  rotationDeg: number;
  gridMw: number;
  substations: NearbySub[];
  lines: NearbyLine[];
  bands: LineBand[];
  plants: NearbyPlant[];
  dataCenters: NearbyDc[];
  screen: ScreenResult;
  redundancyNote: string;
  lineSource: 'power-tiles' | 'partial-extract' | 'none';
  subSource: 'power-tiles' | 'geojson' | 'none';
  highlight: MapHighlight;
  /** Set when the drop was a "what fits here" estimate. */
  fit: FitEstimate | null;
}

const BANDS = [69, 115, 138, 230, 345, 500, 735];

export interface ReportInputs {
  spec: BuildingSpec;
  center: LonLat;
  rotationDeg: number;
  lineFeatures: RawFeature[];
  subFeatures: RawFeature[];
  plants: PlantRow[];
  dataCenters: DcRow[];
  lineSource: SiteReport['lineSource'];
  subSource: SiteReport['subSource'];
  dataAsOf: DataAsOf;
  fit?: FitEstimate | null;
}

function closestAtOrAbove(lines: NearbyLine[], minKv: number): NearbyLine | null {
  let best: NearbyLine | null = null;
  for (const line of lines) {
    if (line.voltageKv == null || line.voltageKv < minKv) continue;
    if (!best || line.miles < best.miles) best = line;
  }
  return best;
}

export function buildReport(input: ReportInputs): SiteReport {
  const lines = rankLines(input.center, input.lineFeatures);
  const rankedSubs = nearestSubstations(input.center, input.subFeatures, 40);
  const substations = rankedSubs.slice(0, 3);
  const plants = nearestPlants(input.center, input.plants, 3);
  const dataCenters = nearestDataCenters(input.center, input.dataCenters, 3);
  const mw = gridMw(input.spec);
  const hasLineData = input.lineSource !== 'none' && lines.length > 0;
  const hasSubData = input.subSource !== 'none' && rankedSubs.length > 0;
  const screen = screenLoad(mw, lines.map((line) => ({
    miles: line.miles,
    voltageKv: line.voltageKv,
    id: line.objectId,
  })), hasLineData, {
    redundancy: input.spec.redundancy,
    hasSubData,
    substations: rankedSubs.map((sub) => ({
      miles: sub.miles,
      id: sub.objectId || `${sub.lng.toFixed(4)},${sub.lat.toFixed(4)}`,
    })),
  });
  const qualifying = closestAtOrAbove(lines, screen.minKv);
  const nearest = lines[0] ?? null;
  const same = nearest && qualifying && nearest.objectId && nearest.objectId === qualifying.objectId;

  const redundancyLabel = REDUNDANCY_SCREEN_LABEL[input.spec.redundancy] ?? input.spec.redundancy;
  let redundancyNote = 'N does not ask for a second feed.';
  if (input.spec.redundancy === 'N+1' || input.spec.redundancy === '2N' || input.spec.redundancy === 'block') {
    const label = redundancyLabel;
    if (screen.secondFeed === 'met' && screen.secondFeedBy === 'lines') {
      redundancyNote = `${label} found two distinct lines at or above ${screen.minKv} kV inside ${screen.withinMiles} miles. Shared corridors are not separated.`;
    } else if (screen.secondFeed === 'met') {
      redundancyNote = `${label} found two distinct substations inside ${screen.withinMiles} miles. That is not a second circuit.`;
    } else if (screen.secondFeed === 'skipped') {
      redundancyNote = `${label} second-feed screen did not run. No line or substation features were available.`;
    } else {
      redundancyNote = `${label} wants two distinct lines at or above ${screen.minKv} kV, or two distinct substations, inside ${screen.withinMiles} miles. This drop does not show that pair.`;
    }
  }

  return {
    generatedAt: new Date().toISOString(),
    dataAsOf: input.dataAsOf,
    spec: input.spec,
    center: input.center,
    rotationDeg: input.rotationDeg,
    gridMw: mw,
    substations,
    lines: lines.slice(0, 4),
    bands: BANDS.map((minKv) => ({ minKv, line: closestAtOrAbove(lines, minKv) })),
    plants,
    dataCenters,
    screen,
    redundancyNote,
    lineSource: lines.length ? input.lineSource : 'none',
    subSource: substations.length ? input.subSource : 'none',
    fit: input.fit ?? null,
    highlight: {
      sub: substations[0] ? [substations[0].lng, substations[0].lat] : null,
      subObjectId: substations[0]?.objectId ?? null,
      nearestLine: same ? null : nearest?.geometry ?? null,
      nearestObjectId: same ? null : nearest?.objectId ?? null,
      qualifyingLine: qualifying?.geometry ?? null,
      qualifyingObjectId: qualifying?.objectId ?? null,
    },
  };
}

export function reportTitle(report: SiteReport): string {
  const [lng, lat] = report.center;
  return `${report.spec.label} · ${lat.toFixed(2)}, ${lng.toFixed(2)} · ${formatMw(report.gridMw)} MW grid`;
}
