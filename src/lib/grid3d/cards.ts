import type { InspectedFeature } from '../../components/map/InfoCard';
import { plantHex } from './styleAdapter';
import { osmDate } from './dates';
import type { PlantDraft, SpanDraft, TowerDraft } from './assemble';
import type { GridRecord } from './records';
import { EIA_HREF, EIA_SOURCE, OSM_HREF, OSM_SOURCE, USPVDB_HREF, USPVDB_SOURCE, USWTDB_HREF, USWTDB_SOURCE } from './sources';
import type { SolarArray, WindTurbine } from './usgs';
import { voltageColor } from './voltage';

const KIND_LABEL: Record<TowerDraft['kind'], string> = {
  lattice: 'Lattice',
  monopole: 'Monopole',
  'h-frame': 'H-frame',
};

export function towerRecord(tower: TowerDraft): GridRecord {
  const voltage = tower.voltageKv == null ? null : `${formatKv(tower.voltageKv)} kV`;
  return {
    id: tower.id,
    kind: 'tower',
    title: tower.power === 'pole' ? 'Transmission pole' : 'Transmission tower',
    subtitle: voltage ?? undefined,
    accent: hex(voltageColor(tower.voltageKv)),
    tag: voltage ? { label: voltage, color: hex(voltageColor(tower.voltageKv)) } : undefined,
    rows: [
      { label: 'Structure', value: KIND_LABEL[tower.kind], hint: tower.design ? `OpenStreetMap design: ${tower.design}` : 'Chosen from voltage. OpenStreetMap has no design tag.' },
      {
        label: 'Height',
        value: tower.heightEstimated ? `${Math.round(tower.heightM)} m (estimated height)` : `${tower.heightM} m`,
        hint: tower.heightEstimated
          ? (tower.voltageKv == null
            ? 'OpenStreetMap has no height and the line has no voltage. This is a mid-range estimate, not a surveyed height.'
            : 'Estimated from the line voltage. OpenStreetMap has no height tag.')
          : 'OpenStreetMap height tag.',
      },
      { label: 'Voltage', value: voltage, hint: tower.voltageKv == null ? 'Not tagged on the OpenStreetMap line.' : undefined },
      { label: 'Source', value: `${OSM_SOURCE} power=${tower.power}` },
      { label: 'Source date', value: tower.sourceDate, hint: tower.sourceDate ? 'OpenStreetMap element timestamp.' : 'The extract did not include a timestamp.' },
      { label: 'OSM id', value: `node/${tower.osmId}` },
    ],
    badges: [
      { label: OSM_SOURCE, href: `https://www.openstreetmap.org/node/${tower.osmId}` },
    ],
    explainer: 'Placed on the OpenStreetMap node. No tower was added where OSM has no tower or pole.',
    lngLat: [tower.lng, tower.lat],
  };
}

export function wireRecord(span: SpanDraft, lngLat: [number, number]): GridRecord {
  const voltage = span.voltageKv == null ? null : `${formatKv(span.voltageKv)} kV`;
  const shield = span.shield1 != null;
  return {
    id: span.id,
    kind: 'wire',
    title: 'Transmission span',
    subtitle: voltage ?? undefined,
    accent: hex(voltageColor(span.voltageKv)),
    tag: voltage ? { label: voltage, color: hex(voltageColor(span.voltageKv)) } : undefined,
    rows: [
      { label: 'Span', value: `${Math.round(span.lengthM)} m` },
      { label: 'Conductors', value: shield ? '3 phases + shield wire' : '3 phases' },
      { label: 'Voltage', value: voltage, hint: span.voltageKv == null ? 'Not tagged on the OpenStreetMap line.' : undefined },
      { label: 'Source', value: `${OSM_SOURCE} power=line` },
      { label: 'Source date', value: span.sourceDate, hint: span.sourceDate ? 'OpenStreetMap way timestamp.' : 'The extract did not include a timestamp.' },
      { label: 'OSM id', value: `way/${span.wayId}` },
    ],
    badges: [{ label: OSM_SOURCE, href: `https://www.openstreetmap.org/way/${span.wayId}` }],
    explainer: shield
      ? 'Catenary sag between consecutive OpenStreetMap towers, seated on terrain. Shield wire is drawn at 230 kV and above.'
      : 'Catenary sag between consecutive OpenStreetMap towers, seated on terrain. Spans without tower nodes stay on the flat line.',
    lngLat,
  };
}

export function turbineRecord(turbine: WindTurbine): GridRecord {
  const dated = turbine.imageryDate || turbine.datasetDate;
  return {
    id: turbine.id,
    kind: 'turbine',
    title: turbine.name,
    subtitle: turbine.capacityKw ? `${(turbine.capacityKw / 1000).toFixed(2)} MW` : undefined,
    accent: plantHex('Wind'),
    tag: { label: 'Wind', color: plantHex('Wind') },
    rows: [
      { label: 'Hub height', value: turbine.hubHeightM ? `${turbine.hubHeightM} m` : null, hint: turbine.hubHeightM ? 'Reported by USWTDB.' : 'Not in this USWTDB record, so no tower was scaled.' },
      { label: 'Rotor diameter', value: turbine.rotorDiameterM ? `${turbine.rotorDiameterM} m` : null, hint: turbine.rotorDiameterM ? 'Reported by USWTDB.' : 'Not in this USWTDB record, so no rotor was scaled.' },
      { label: 'Capacity', value: turbine.capacityKw ? `${turbine.capacityKw} kW` : null },
      { label: 'Turbine', value: [turbine.manufacturer, turbine.model].filter(Boolean).join(' ') || null },
      { label: 'Year online', value: turbine.year ? String(turbine.year) : null },
      { label: 'Source', value: USWTDB_SOURCE },
      { label: 'Imagery date', value: turbine.imageryDate, hint: turbine.imagerySource ? `Imagery: ${turbine.imagerySource}` : undefined },
      { label: 'Dataset updated', value: turbine.datasetDate, hint: 'USWTDB feature service last edit.' },
      { label: 'Case id', value: turbine.caseId ? String(turbine.caseId) : null },
    ],
    badges: [{ label: 'USWTDB', href: USWTDB_HREF }],
    explainer: dated
      ? 'Location, hub height, and rotor diameter are the USWTDB record. Blade spin is illustrative. USWTDB does not include yaw.'
      : 'Location is the USWTDB record. The service did not include a date on this turbine.',
    lngLat: [turbine.lng, turbine.lat],
  };
}

export function solarRecord(array: SolarArray): GridRecord {
  return {
    id: array.id,
    kind: 'solar',
    title: array.name,
    subtitle: array.acMw ? `${array.acMw} MW AC` : undefined,
    accent: plantHex('Solar'),
    tag: { label: 'Solar', color: plantHex('Solar') },
    rows: [
      { label: 'AC capacity', value: array.acMw ? `${array.acMw} MW` : null },
      { label: 'DC capacity', value: array.dcMw ? `${array.dcMw} MW` : null },
      { label: 'Technology', value: array.tech },
      { label: 'Year online', value: array.year ? String(array.year) : null },
      { label: 'State', value: array.state },
      { label: 'Source', value: USPVDB_SOURCE },
      { label: 'Imagery date', value: array.imageryDate },
      { label: 'Dataset updated', value: array.datasetDate, hint: 'USPVDB feature service last edit.' },
      { label: 'Case id', value: array.caseId ? String(array.caseId) : null },
    ],
    badges: [{ label: 'USPVDB', href: USPVDB_HREF }],
    explainer: 'Array boundary is the USPVDB polygon, draped on the terrain. Panel texture is a symbol, not a surveyed module layout.',
    lngLat: [array.lng, array.lat],
  };
}

export function plantRecord(plant: PlantDraft, eia: { name?: string; capacityMW?: number; plantType?: string } | null): GridRecord {
  const tech = plant.tech || eia?.plantType || null;
  const accent = plantHex(tech);
  const rows: GridRecord['rows'] = [
    { label: 'OSM type', value: plant.sourceTag, hint: plant.sourceTag ? 'plant:source on the OpenStreetMap feature.' : 'OpenStreetMap has no plant:source tag, so no type model was added.' },
    { label: 'Operator', value: plant.operator },
    { label: 'Model', value: modelLabel(plant.model), hint: plant.model ? 'Schematic type model on the footprint. Not an individually surveyed structure.' : null },
    { label: 'Source', value: `${OSM_SOURCE} power=plant` },
    { label: 'Source date', value: plant.sourceDate, hint: plant.sourceDate ? 'OpenStreetMap element timestamp.' : 'The extract did not include a timestamp.' },
    { label: 'OSM id', value: plant.osmId.replace('-', '/') },
  ];
  if (eia) {
    rows.push(
      { label: 'EIA name', value: eia.name || null },
      { label: 'EIA capacity', value: eia.capacityMW ? `${Math.round(eia.capacityMW)} MW` : null, hint: 'Nearest EIA-860M plant within 2 km. The footprint is still the OSM polygon.' },
    );
  }
  const href = plant.osmId.startsWith('way-')
    ? `https://www.openstreetmap.org/way/${plant.osmId.slice(4)}`
    : plant.osmId.startsWith('relation-')
      ? `https://www.openstreetmap.org/relation/${plant.osmId.slice(9)}`
      : OSM_HREF;
  return {
    id: plant.id,
    kind: 'plant',
    title: plant.name,
    accent,
    tag: tech ? { label: tech, color: accent } : undefined,
    rows,
    badges: [
      { label: OSM_SOURCE, href },
      ...(eia ? [{ label: EIA_SOURCE, href: EIA_HREF }] : []),
    ],
    explainer: 'Footprint is the OpenStreetMap power=plant polygon. The model sits on that footprint and does not add a location OSM does not have.',
    lngLat: plant.centroid,
  };
}

export function gridRecordCard(record: GridRecord, screenPoint?: { x: number; y: number }): InspectedFeature {
  const kind = record.kind === 'tower' || record.kind === 'wire' ? 'transmission' : 'plant';
  return {
    kind,
    id: record.id,
    title: record.title,
    subtitle: record.subtitle,
    metrics: [],
    lngLat: record.lngLat,
    screenPoint,
    pinned: true,
    accent: record.accent,
    headline: record.subtitle,
    tag: record.tag,
    rows: record.rows,
    badges: record.badges,
    explainer: record.explainer,
  };
}

function modelLabel(model: PlantDraft['model']): string | null {
  if (model === 'cooling-tower') return 'Cooling tower (schematic)';
  if (model === 'gas-hall') return 'Turbine hall and stacks (schematic)';
  if (model === 'dam') return 'Dam (schematic)';
  if (model === 'battery') return 'Battery containers (schematic)';
  if (model === 'hall') return 'Hall (schematic)';
  return null;
}

function formatKv(kv: number): string {
  return Number.isInteger(kv) ? String(kv) : kv.toFixed(1);
}

function hex(color: [number, number, number, number]): string {
  const part = (n: number) => n.toString(16).padStart(2, '0');
  return `#${part(color[0])}${part(color[1])}${part(color[2])}`;
}

export function sourceDateLabel(timestamp: string | null | undefined): string | null {
  return osmDate(timestamp);
}
