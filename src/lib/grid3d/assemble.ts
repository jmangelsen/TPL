/**
 * Turn an Overpass extract into towers, catenary spans, and plant footprints.
 * A line with fewer than two tower or pole nodes produces no span: the map
 * keeps its existing flat line for that corridor.
 */

import { osmDate } from './dates';
import { haversineM, polylineLengthM, ringCentroid, ringSizeM, type LngLat } from './geo';
import type { FootprintHit } from './structures';
import type { OsmExtract, OsmNode, OsmRelation, OsmTags, OsmWay } from './overpass';
import {
  SHIELD_ATTACHMENT_FRACTION,
  spanIsDrawn,
  attachmentFraction,
  classifyStructure,
  hasShieldWire,
  phaseSpacingM,
  structureHeight,
  type StructureKind,
} from './towerHeight';
import { parseVoltageKv, voltageAllowed } from './voltage';

export type TowerDraft = {
  id: string;
  osmId: number;
  lng: number;
  lat: number;
  power: 'tower' | 'pole';
  kind: StructureKind;
  heightM: number;
  heightEstimated: boolean;
  voltageKv: number | null;
  design: string | null;
  sourceDate: string | null;
};

export type SpanDraft = {
  id: string;
  wayId: number;
  path: LngLat[];
  lengthM: number;
  voltageKv: number | null;
  sourceDate: string | null;
  h1: number;
  h2: number;
  shield1: number | null;
  shield2: number | null;
  spacingM: number;
  kindA: StructureKind;
  kindB: StructureKind;
};

export type PlantModelKind = 'cooling-tower' | 'gas-hall' | 'dam' | 'battery' | 'hall';

export type PlantDraft = {
  id: string;
  osmId: string;
  name: string;
  sourceTag: string | null;
  operator: string | null;
  rings: LngLat[][];
  centroid: LngLat;
  widthM: number;
  depthM: number;
  sourceDate: string | null;
  model: PlantModelKind | null;
  tech: string | null;
  /** Building and man_made footprints inside the plant polygon. */
  structures?: FootprintHit[];
};

export type AssembledGrid = {
  towers: TowerDraft[];
  spans: SpanDraft[];
  plants: PlantDraft[];
};

const MAX_TOWERS = 1800;
const MAX_SPANS = 2400;

export type AssembleOptions = {
  maxTowers?: number;
  maxSpans?: number;
  /** Drop lines with no voltage tag, and lines below this kV. */
  minKv?: number;
};

export function assembleOsm(
  extract: OsmExtract,
  bands: Record<string, boolean> | null,
  options?: AssembleOptions,
): AssembledGrid {
  const maxTowers = options?.maxTowers ?? MAX_TOWERS;
  const maxSpans = options?.maxSpans ?? MAX_SPANS;
  const minKv = options?.minKv;
  const lineOk = (kv: number | null) => {
    if (minKv != null && (kv == null || kv < minKv)) return false;
    return voltageAllowed(kv, bands);
  };
  const lineWays = extract.ways.filter((way) => way.tags.power === 'line');
  const voltageByNode = new Map<number, number>();
  for (const way of lineWays) {
    const kv = parseVoltageKv(way.tags.voltage);
    if (!lineOk(kv) || kv == null) continue;
    for (const id of way.nodeIds) {
      const prev = voltageByNode.get(id);
      if (prev == null || kv > prev) voltageByNode.set(id, kv);
    }
  }

  const towers: TowerDraft[] = [];
  const seen = new Set<number>();
  for (const way of lineWays) {
    const kv = parseVoltageKv(way.tags.voltage);
    if (!lineOk(kv)) continue;
    for (const id of way.nodeIds) {
      if (seen.has(id)) continue;
      const node = extract.nodes.get(id);
      if (!node) continue;
      const power = structurePower(node);
      if (!power) continue;
      seen.add(id);
      towers.push(towerFrom(node, power, voltageByNode.get(id) ?? kv));
    }
  }
  towers.sort((a, b) => (b.voltageKv ?? 0) - (a.voltageKv ?? 0));
  const kept = towers.slice(0, maxTowers);
  const keptIds = new Set(kept.map((tower) => tower.osmId));
  const byId = new Map(kept.map((tower) => [tower.osmId, tower]));

  const spans: SpanDraft[] = [];
  const usedPoles = new Set<number>();
  for (const way of lineWays) {
    const kv = parseVoltageKv(way.tags.voltage);
    if (!lineOk(kv)) continue;
    const coords: { node: OsmNode; structure: boolean }[] = [];
    for (const id of way.nodeIds) {
      const node = extract.nodes.get(id);
      if (!node) continue;
      coords.push({ node, structure: keptIds.has(id) && structurePower(node) != null });
    }
    const indexes: number[] = [];
    coords.forEach((row, index) => {
      if (row.structure) indexes.push(index);
    });
    if (indexes.length < 2) continue;
    for (let i = 1; i < indexes.length && spans.length < maxSpans; i++) {
      const from = indexes[i - 1];
      const to = indexes[i];
      const slice = coords.slice(from, to + 1).map((row) => [row.node.lng, row.node.lat] as LngLat);
      const lengthM = polylineLengthM(slice);
      const a = byId.get(coords[from].node.id);
      const b = byId.get(coords[to].node.id);
      if (!a || !b || !spanIsDrawn(a.power, b.power, lengthM)) continue;
      if (a.power === 'pole') usedPoles.add(a.osmId);
      if (b.power === 'pole') usedPoles.add(b.osmId);
      const shield = hasShieldWire(kv);
      spans.push({
        id: `way-${way.id}-${a.osmId}-${b.osmId}`,
        wayId: way.id,
        path: slice,
        lengthM,
        voltageKv: kv,
        sourceDate: osmDate(way.timestamp),
        h1: a.heightM * attachmentFraction(a.kind),
        h2: b.heightM * attachmentFraction(b.kind),
        shield1: shield ? a.heightM * SHIELD_ATTACHMENT_FRACTION : null,
        shield2: shield ? b.heightM * SHIELD_ATTACHMENT_FRACTION : null,
        spacingM: phaseSpacingM(kv),
        kindA: a.kind,
        kindB: b.kind,
      });
    }
  }

  const towersOut = kept.filter((tower) => tower.power !== 'pole' || usedPoles.has(tower.osmId));
  return { towers: towersOut, spans, plants: plantDrafts(extract) };
}

function structurePower(node: OsmNode): 'tower' | 'pole' | null {
  const power = node.tags.power;
  if (power === 'tower' || power === 'pole') return power;
  return null;
}

function towerFrom(node: OsmNode, power: 'tower' | 'pole', voltageKv: number | null): TowerDraft {
  const design = node.tags.design || node.tags['tower:type'] || node.tags.structure || null;
  const height = structureHeight({ power, voltageKv, osmHeight: node.tags.height });
  const kind = classifyStructure({ power, voltageKv, design });
  return {
    id: `osm-node-${node.id}`,
    osmId: node.id,
    lng: node.lng,
    lat: node.lat,
    power,
    kind,
    heightM: height.meters,
    heightEstimated: height.estimated,
    voltageKv,
    design,
    sourceDate: osmDate(node.timestamp),
  };
}

function plantDrafts(extract: OsmExtract): PlantDraft[] {
  const out: PlantDraft[] = [];
  for (const way of extract.ways) {
    if (way.tags.power !== 'plant') continue;
    const ring = wayRing(way, extract.nodes);
    if (!ring) continue;
    out.push(plantFrom(`way-${way.id}`, way.tags, way.timestamp, [ring]));
  }
  for (const relation of extract.relations) {
    if (relation.tags.power !== 'plant') continue;
    const rings = relationRings(relation, extract);
    if (!rings.length) continue;
    out.push(plantFrom(`relation-${relation.id}`, relation.tags, relation.timestamp, rings));
  }
  return out;
}

function plantFrom(id: string, tags: OsmTags, timestamp: string | null, rings: LngLat[][]): PlantDraft {
  const outer = rings[0];
  const size = ringSizeM(outer);
  const sourceTag = tags['plant:source'] || tags['plant:method'] || null;
  const tech = techFromSource(sourceTag);
  return {
    id: `osm-plant-${id}`,
    osmId: id,
    name: tags.name || 'Power plant',
    sourceTag,
    operator: tags.operator || tags.owner || null,
    rings,
    centroid: ringCentroid(outer),
    widthM: size.widthM,
    depthM: size.depthM,
    sourceDate: osmDate(timestamp),
    model: modelFromSource(sourceTag),
    tech,
  };
}

export function techFromSource(source: string | null): string | null {
  const key = (source || '').toLowerCase();
  if (!key) return null;
  if (key.includes('nuclear')) return 'Nuclear';
  if (key.includes('coal')) return 'Coal';
  if (key.includes('gas')) return 'Natural Gas';
  if (key.includes('hydro')) return 'Hydro';
  if (key.includes('wind')) return 'Wind';
  if (key.includes('solar')) return 'Solar';
  if (key.includes('battery') || key.includes('storage')) return 'Storage';
  if (key.includes('oil') || key.includes('petroleum')) return 'Oil';
  if (key.includes('geothermal')) return 'Geothermal';
  if (key.includes('bio') || key.includes('waste')) return 'Biomass';
  return null;
}

export function modelFromSource(source: string | null): PlantModelKind | null {
  const key = (source || '').toLowerCase();
  if (!key) return null;
  if (key.includes('nuclear') || key.includes('coal')) return 'cooling-tower';
  if (key.includes('gas') || key.includes('oil') || key.includes('petroleum')) return 'gas-hall';
  if (key.includes('hydro')) return 'dam';
  if (key.includes('battery') || key.includes('storage')) return 'battery';
  if (key.includes('bio') || key.includes('waste') || key.includes('geothermal')) return 'hall';
  return null;
}

function wayRing(way: OsmWay, nodes: Map<number, OsmNode>): LngLat[] | null {
  const ring: LngLat[] = [];
  for (const id of way.nodeIds) {
    const node = nodes.get(id);
    if (!node) return null;
    ring.push([node.lng, node.lat]);
  }
  return closeRing(ring);
}

function relationRings(relation: OsmRelation, extract: OsmExtract): LngLat[][] {
  const outers: LngLat[][] = [];
  const open: LngLat[][] = [];
  for (const member of relation.members) {
    if (member.type !== 'way') continue;
    if (member.role && member.role !== 'outer' && member.role !== '') continue;
    const way = extract.ways.find((item) => item.id === member.ref);
    if (!way) continue;
    const line: LngLat[] = [];
    let complete = true;
    for (const id of way.nodeIds) {
      const node = extract.nodes.get(id);
      if (!node) {
        complete = false;
        break;
      }
      line.push([node.lng, node.lat]);
    }
    if (!complete || line.length < 2) continue;
    const closed = closeRing(line);
    if (closed && samePoint(line[0], line[line.length - 1])) outers.push(closed);
    else open.push(line);
  }
  const stitched = stitch(open);
  return [...outers, ...stitched];
}

function stitch(lines: LngLat[][]): LngLat[][] {
  const pool = lines.map((line) => line.slice());
  const rings: LngLat[][] = [];
  while (pool.length) {
    const chain = pool.shift();
    if (!chain) break;
    let grew = true;
    while (grew) {
      grew = false;
      for (let i = 0; i < pool.length; i++) {
        const other = pool[i];
        const joined = joinLines(chain, other);
        if (!joined) continue;
        chain.splice(0, chain.length, ...joined);
        pool.splice(i, 1);
        grew = true;
        break;
      }
    }
    const closed = closeRing(chain);
    if (closed && samePoint(chain[0], chain[chain.length - 1])) rings.push(closed);
  }
  return rings;
}

function joinLines(a: LngLat[], b: LngLat[]): LngLat[] | null {
  if (samePoint(a[a.length - 1], b[0])) return a.concat(b.slice(1));
  if (samePoint(a[a.length - 1], b[b.length - 1])) return a.concat(b.slice(0, -1).reverse());
  if (samePoint(a[0], b[b.length - 1])) return b.concat(a.slice(1));
  if (samePoint(a[0], b[0])) return b.reverse().concat(a.slice(1));
  return null;
}

function closeRing(line: LngLat[]): LngLat[] | null {
  if (line.length < 3) return null;
  const ring = line.slice();
  if (!samePoint(ring[0], ring[ring.length - 1])) ring.push([ring[0][0], ring[0][1]]);
  if (ring.length < 4) return null;
  if (haversineM(ring[0], ring[Math.floor(ring.length / 2)]) < 5 && ring.length < 6) return null;
  return ring;
}

function samePoint(a: LngLat, b: LngLat): boolean {
  return Math.abs(a[0] - b[0]) < 1e-5 && Math.abs(a[1] - b[1]) < 1e-5;
}
