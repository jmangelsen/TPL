import type { InspectedFeature } from '../../components/map/InfoCard';
import { CAMPUS_LANDMARK } from '../gridStyle';
import type { DcCampus } from './types';

const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function formatSourceDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso;
  return `${Number(m[3])} ${MONTH[Number(m[2]) - 1]} ${m[1]}`;
}

export function mwLine(campus: DcCampus): string {
  const quality = campus.mwQuality === 'estimated' ? 'estimated' : campus.mwQuality === 'filed' ? 'filed' : 'reported';
  return `${campus.mw.toLocaleString('en-US')} MW IT (${quality})`;
}

export function heightLine(campus: DcCampus): string {
  if (campus.measuredHeightCount <= 0) return `${campus.buildingCount} buildings, height estimated at 13.5 m`;
  if (campus.measuredHeightCount >= campus.buildingCount) return `${campus.buildingCount} buildings, heights from OpenStreetMap`;
  return `${campus.measuredHeightCount} of ${campus.buildingCount} buildings have an OpenStreetMap height; the rest are estimated at 13.5 m`;
}

export function substationLine(campus: DcCampus): string {
  if (campus.substationFootprint === 'none') return 'Not found in OpenStreetMap';
  const name = campus.substationName?.trim() || 'Unnamed';
  const kv = campus.voltageKV != null ? `, ${campus.voltageKV} kV` : ', voltage not tagged';
  if (campus.substationFootprint === 'point') return `${name}${kv} (mapped point; yard is illustrative)`;
  return `${name}${kv}`;
}

export function tieLine(campus: DcCampus): string {
  if (campus.tieStatus === 'unmapped') return 'Not mapped';
  const kv = campus.tieVoltageKV != null ? `, ${campus.tieVoltageKV} kV` : '';
  const word = campus.tieStatus === 'confirmed' ? 'Confirmed' : 'Inferred';
  return `${word}${kv}`;
}

export function campusCard(
  campus: DcCampus,
  base: { lngLat: [number, number]; screenPoint?: { x: number; y: number }; pinned?: boolean },
): InspectedFeature {
  const when = formatSourceDate(campus.mwSourceDate);
  return {
    kind: 'dataCenter',
    id: `dc3d:${campus.id}`,
    title: campus.name,
    metrics: [],
    ...base,
    properties: { dc3d: campus.id },
    accent: CAMPUS_LANDMARK.color,
    headline: mwLine(campus),
    tag: { label: campus.status === 'operating' ? 'Operating' : campus.status, color: CAMPUS_LANDMARK.color },
    rows: [
      { label: 'Operator', value: campus.operator },
      { label: 'Operating MW', value: mwLine(campus) },
      { label: 'MW source', value: `${campus.mwSourceName}, ${when}` },
      { label: 'Buildings', value: String(campus.buildingCount) },
      { label: 'Heights', value: heightLine(campus) },
      { label: 'Substation', value: substationLine(campus) },
      { label: 'Voltage', value: campus.voltageKV != null ? `${campus.voltageKV} kV` : campus.tieVoltageKV != null ? `${campus.tieVoltageKV} kV on the tie` : null },
      { label: 'Grid tie', value: tieLine(campus) },
      { label: 'Tie source', value: `${campus.tieSourceName}, ${formatSourceDate(campus.tieSourceDate)}` },
      { label: 'Status', value: 'Operating' },
      { label: 'Location', value: campus.location },
    ],
    badges: [
      { label: campus.mwSourceName, href: campus.mwSourceUrl },
      { label: campus.primarySourceName, href: campus.primarySourceUrl },
      { label: campus.tieSourceName, href: campus.tieSourceUrl },
    ],
    explainer: [
      campus.mwNote,
      campus.operatorNote,
      'Rooftop cooling units and the generator row are illustrative: a typical single-story hall layout, not a field survey. Anything OpenStreetMap maps (footprints, a substation polygon, a generator, a cooling tower) is labeled from that source. A solid grid tie is a transmission line that meets the mapped substation. A dashed tie is inferred and labeled on the map.',
      campus.tieNote,
    ].filter(Boolean).join(' '),
  };
}
