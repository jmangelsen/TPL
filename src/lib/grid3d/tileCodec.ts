/**
 * Property names shared by the tile build and the client.
 * Heights and span pairing are already computed. The client does not redo them.
 */

import type { PlantDraft, PlantModelKind, SpanDraft, TowerDraft } from './assemble';
import type { FootprintHit } from './structures';
import type { StructureKind } from './towerHeight';
import type { SolarArray, WindTurbine } from './usgs';
import type { MvtFeature } from './mvt';
import type { LngLat } from './geo';

type Props = Record<string, unknown>;

export function towerFeature(tower: TowerDraft): MvtFeature {
  return {
    id: tower.osmId > 0 && tower.osmId < 2 ** 31 ? tower.osmId : undefined,
    geom: { type: 1, points: [[tower.lng, tower.lat]] },
    properties: {
      id: tower.id,
      h: round(tower.heightM),
      est: tower.heightEstimated ? 1 : 0,
      kind: tower.kind,
      kv: tower.voltageKv ?? '',
      pwr: tower.power,
      date: tower.sourceDate ?? '',
      design: tower.design ?? '',
    },
  };
}

export function spanFeature(span: SpanDraft): MvtFeature {
  return {
    geom: { type: 2, lines: [span.path] },
    properties: {
      id: span.id,
      way: span.wayId,
      kv: span.voltageKv ?? '',
      h1: round(span.h1),
      h2: round(span.h2),
      s1: span.shield1 == null ? '' : round(span.shield1),
      s2: span.shield2 == null ? '' : round(span.shield2),
      sp: round(span.spacingM),
      len: Math.round(span.lengthM),
      date: span.sourceDate ?? '',
    },
  };
}

export function plantFeature(plant: PlantDraft): MvtFeature {
  return {
    geom: { type: 3, rings: plant.rings },
    properties: {
      id: plant.id,
      name: plant.name,
      tech: plant.tech ?? '',
      model: plant.model ?? '',
      src: plant.sourceTag ?? '',
      op: plant.operator ?? '',
      date: plant.sourceDate ?? '',
      w: Math.round(plant.widthM),
      d: Math.round(plant.depthM),
    },
  };
}

export function structureFeature(hit: FootprintHit): MvtFeature {
  return {
    geom: { type: 3, rings: [hit.ring] },
    properties: {
      id: hit.id,
      pid: hit.plantId ?? '',
      mm: hit.tags.man_made ?? '',
      bld: hit.tags.building ?? '',
      pwr: hit.tags.power ?? '',
      ind: hit.tags.industrial ?? '',
      res: hit.tags.resource ?? '',
      h: hit.tags.height ?? '',
    },
  };
}

export function structureFromProps(props: Props, ring: LngLat[]): FootprintHit | null {
  const id = str(props.id);
  const pid = str(props.pid);
  if (!id || !pid || ring.length < 3) return null;
  let lng = 0;
  let lat = 0;
  for (const [x, y] of ring) {
    lng += x;
    lat += y;
  }
  return {
    id,
    plantId: pid,
    tags: {
      man_made: str(props.mm),
      building: str(props.bld),
      power: str(props.pwr),
      industrial: str(props.ind),
      resource: str(props.res),
      height: str(props.h),
    },
    ring,
    lng: lng / ring.length,
    lat: lat / ring.length,
  };
}

export function turbineFeature(turbine: WindTurbine): MvtFeature {
  return {
    geom: { type: 1, points: [[turbine.lng, turbine.lat]] },
    properties: {
      id: turbine.id,
      name: turbine.name,
      case: turbine.caseId ?? '',
      year: turbine.year ?? '',
      manu: turbine.manufacturer ?? '',
      model: turbine.model ?? '',
      cap: turbine.capacityKw ?? '',
      hh: turbine.hubHeightM ?? '',
      rd: turbine.rotorDiameterM ?? '',
      img: turbine.imageryDate ?? '',
      isrc: turbine.imagerySource ?? '',
      date: turbine.datasetDate ?? '',
    },
  };
}

export function solarFeature(array: SolarArray): MvtFeature {
  return {
    geom: { type: 3, rings: array.rings },
    properties: {
      id: array.id,
      name: array.name,
      case: array.caseId ?? '',
      ac: array.acMw ?? '',
      dc: array.dcMw ?? '',
      year: array.year ?? '',
      state: array.state ?? '',
      tech: array.tech ?? '',
      img: array.imageryDate ?? '',
      date: array.datasetDate ?? '',
      lng: array.lng,
      lat: array.lat,
    },
  };
}

export function towerFromProps(props: Props, lng: number, lat: number): TowerDraft | null {
  const id = str(props.id);
  if (!id) return null;
  const power = props.pwr === 'pole' ? 'pole' : 'tower';
  const kind = kindOf(props.kind);
  return {
    id,
    osmId: Number(String(id).replace(/\D/g, '')) || 0,
    lng,
    lat,
    power,
    kind,
    heightM: num(props.h) ?? (power === 'pole' ? 12 : 28),
    heightEstimated: props.est !== 0 && props.est !== '0',
    voltageKv: num(props.kv),
    design: str(props.design),
    sourceDate: str(props.date),
  };
}

export function spanFromProps(props: Props, path: LngLat[]): SpanDraft | null {
  const id = str(props.id);
  if (!id || path.length < 2) return null;
  return {
    id,
    wayId: num(props.way) ?? 0,
    path,
    lengthM: num(props.len) ?? 0,
    voltageKv: num(props.kv),
    sourceDate: str(props.date),
    h1: num(props.h1) ?? 0,
    h2: num(props.h2) ?? 0,
    shield1: num(props.s1),
    shield2: num(props.s2),
    spacingM: num(props.sp) ?? 4,
    kindA: 'lattice',
    kindB: 'lattice',
  };
}

export function plantFromProps(props: Props, rings: LngLat[][]): PlantDraft | null {
  const id = str(props.id);
  if (!id || !rings.length) return null;
  const outer = rings[0];
  const centroid = centerOf(outer);
  const model = modelOf(props.model);
  return {
    id,
    osmId: id,
    name: str(props.name) || 'Power plant',
    sourceTag: str(props.src),
    operator: str(props.op),
    rings,
    centroid,
    widthM: num(props.w) ?? 0,
    depthM: num(props.d) ?? 0,
    sourceDate: str(props.date),
    model,
    tech: str(props.tech),
  };
}

export function turbineFromProps(props: Props, lng: number, lat: number): WindTurbine | null {
  const id = str(props.id);
  if (!id) return null;
  return {
    id,
    lng,
    lat,
    name: str(props.name) || 'Wind turbine',
    caseId: num(props.case),
    year: num(props.year),
    manufacturer: str(props.manu),
    model: str(props.model),
    capacityKw: num(props.cap),
    hubHeightM: num(props.hh),
    rotorDiameterM: num(props.rd),
    imageryDate: str(props.img),
    imagerySource: str(props.isrc),
    datasetDate: str(props.date),
  };
}

export function solarFromProps(props: Props, rings: LngLat[][]): SolarArray | null {
  const id = str(props.id);
  if (!id || !rings.length) return null;
  const centroid = centerOf(rings[0]);
  return {
    id,
    name: str(props.name) || 'Solar array',
    caseId: num(props.case),
    rings,
    lng: num(props.lng) ?? centroid[0],
    lat: num(props.lat) ?? centroid[1],
    acMw: num(props.ac),
    dcMw: num(props.dc),
    year: num(props.year),
    state: str(props.state),
    tech: str(props.tech),
    imageryDate: str(props.img),
    datasetDate: str(props.date),
  };
}

function round(n: number): number {
  return Math.round(n * 100) / 100;
}

function num(value: unknown): number | null {
  if (value == null || value === '') return null;
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return null;
  return n;
}

function str(value: unknown): string | null {
  if (value == null) return null;
  const text = String(value).trim();
  return text ? text : null;
}

function kindOf(value: unknown): StructureKind {
  if (value === 'monopole' || value === 'h-frame' || value === 'lattice') return value;
  return 'lattice';
}

function modelOf(value: unknown): PlantModelKind | null {
  if (value === 'cooling-tower' || value === 'gas-hall' || value === 'dam' || value === 'battery' || value === 'hall') return value;
  return null;
}

function centerOf(ring: LngLat[]): LngLat {
  let lng = 0;
  let lat = 0;
  const n = Math.max(1, ring.length - 1);
  for (let i = 0; i < n; i++) {
    lng += ring[i][0];
    lat += ring[i][1];
  }
  return [lng / n, lat / n];
}
