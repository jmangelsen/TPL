/**
 * Seat assembled assets on terrain. A sample the terrain cannot answer is
 * skipped, never placed at sea level.
 */

import type { Feature, FeatureCollection, Point } from 'geojson';
import { conductorRgba, plantHex, plantRgba, towerSteelRgba, voltageShownAtZoom } from './styleAdapter';
import { plantRecord, solarRecord, towerRecord, turbineRecord, wireRecord } from './cards';
import { bearingDeg, haversineM, polylineLengthM, type LngLat } from './geo';
import { spreadSharedEnds } from './smoothLine';
import { seatOnTerrain, towerFootElevation } from '../seating';
import { seatConductor } from './conductors';
import { placeStructurePad, placeTurbinePad } from './placePad';
import { BLADE_NATIVE_RADIUS, MODEL_FOOTPRINT, MODEL_NATIVE_HEIGHT, modelForStructure, type ModelKind } from './gltf';
import type { PlantDraft, SpanDraft, TowerDraft } from './assemble';
import type { GridRecord } from './records';
import type { SolarArray, WindTurbine } from './usgs';
import { panelsInRing, type SolarPanel } from './solarPanels';
import { solarLabelPoint, solarLabelText } from './solarLabel';
import { structuresForPlant, type StructureRole } from './structures';
import { prepareTransmission } from './towerMerge';

export type TerrainFn = (lng: number, lat: number) => number | null;

const EIA_MATCH_M = 2000;

export type SeatedTower = {
  position: [number, number, number];
  model: ModelKind;
  scale: number;
  /** Deck yaw. 0 keeps model +X east, so the crossarm is perpendicular to a north-south line. */
  heading: number;
  color: [number, number, number, number];
  record: GridRecord;
};

export type SeatedWire = {
  path: [number, number, number][];
  color: [number, number, number, number];
  /** Voltage color. The deck layer paints this directly, brighter at night. */
  glow: [number, number, number, number];
  width: number;
  voltageKv: number | null;
  record: GridRecord;
};

export type SeatedTurbine = {
  base: [number, number, number] | null;
  hub: [number, number, number] | null;
  towerScale: number;
  bladeScale: number;
  nacelleScale: number;
  record: GridRecord;
  /** Median grade of the turbine pad, in drawn-mesh meters. */
  gradeZ?: number;
  skirtBottom?: number;
  padRing?: LngLat[];
};

export type SeatedPlant = {
  position: [number, number, number];
  model: ModelKind;
  scale: [number, number, number];
  heading: number;
  color: [number, number, number, number];
  record: GridRecord;
  /** Cut/fill elevation of the structure pad, in drawn-mesh meters. */
  gradeZ?: number;
  floorZ?: number;
  skirtBottom?: number;
  padRing?: LngLat[];
  role?: StructureRole;
};

export type SeatedSkirt = {
  ring: [number, number, number][];
  height: number;
  color: [number, number, number, number];
};

export type DrapePolygon = {
  gid: string;
  rings: LngLat[][];
  color: string;
  /** Solar arrays carry a name drawn above the panels. */
  name?: string;
  label?: [number, number] | null;
};

export type SeatedScene = {
  key: string;
  ready: boolean;
  towers: SeatedTower[];
  wires: SeatedWire[];
  turbines: SeatedTurbine[];
  plants: SeatedPlant[];
  solar: DrapePolygon[];
  panels: SolarPanel[];
  footprints: DrapePolygon[];
  skirts: SeatedSkirt[];
  /** Ground tracks of tower spans. The draped centerline hides these. */
  coveredPaths: LngLat[][];
  records: GridRecord[];
};


/** Yaw so the model's +X crossarm is perpendicular to the nearest span. */
function towerHeading(lng: number, lat: number, spans: { path: LngLat[] }[]): number {
  let best = 0;
  let bestD = 220;
  for (const span of spans) {
    const path = span.path;
    if (path.length < 2) continue;
    const ends: [LngLat, LngLat, boolean][] = [
      [path[0], path[1], true],
      [path[path.length - 1], path[path.length - 2], false],
    ];
    for (const [tip, next, atStart] of ends) {
      const d = haversineM([lng, lat], tip);
      if (d >= bestD) continue;
      bestD = d;
      const from: LngLat = d < 30 ? [lng, lat] : tip;
      const to: LngLat = d < 30 ? next : (atStart ? path[path.length - 1] : path[0]);
      if (from[0] === to[0] && from[1] === to[1]) continue;
      best = -bearingDeg(from, to);
    }
  }
  return best;
}
type EiaPoint = { lng: number; lat: number; name: string; capacityMW: number; plantType: string };

export function seatScene(opts: {
  towers: TowerDraft[];
  spans: SpanDraft[];
  plants: PlantDraft[];
  turbines: WindTurbine[];
  solar: SolarArray[];
  eia: FeatureCollection<Point> | null | undefined;
  techOn: Record<string, boolean> | null;
  plantsVisible: boolean;
  transmissionVisible: boolean;
  terrain: TerrainFn;
  bboxKey: string;
  zoom?: number;
}): SeatedScene {
  const records: GridRecord[] = [];
  const towers: SeatedTower[] = [];
  const wires: SeatedWire[] = [];
  const turbines: SeatedTurbine[] = [];
  const plants: SeatedPlant[] = [];
  const solar: DrapePolygon[] = [];
  const panels: SolarPanel[] = [];
  const footprints: DrapePolygon[] = [];
  const skirts: SeatedSkirt[] = [];
  const coveredPaths: LngLat[][] = [];
  let missed = 0;
  let attempted = 0;

  if (opts.transmissionVisible) {
    const prepared = prepareTransmission(opts.towers, opts.spans, opts.terrain);
    const spreadPaths = spreadSharedEnds(prepared.spans.map((span) => span.path));
    const seatedSpans = prepared.spans.map((span, index) => {
      const path = spreadPaths[index];
      if (path === span.path) return span;
      return { ...span, path, lengthM: polylineLengthM(path) };
    });
    for (const tower of prepared.towers) {
      if (opts.zoom != null && !voltageShownAtZoom(tower.voltageKv, opts.zoom)) continue;
      attempted += 1;
      const half = Math.max(5, (4.2 * tower.heightM) / MODEL_NATIVE_HEIGHT.lattice);
      const z = towerFootElevation(tower.lng, tower.lat, opts.terrain, half);
      if (z == null) {
        missed += 1;
        continue;
      }
      const record = towerRecord(tower);
      records.push(record);
      const native = MODEL_NATIVE_HEIGHT[tower.kind];
      towers.push({
        position: [tower.lng, tower.lat, z],
        model: tower.kind,
        scale: tower.heightM / native,
        heading: towerHeading(tower.lng, tower.lat, seatedSpans),
        color: tower.power === 'pole' ? [140, 112, 78, 255] : towerSteelRgba(tower.voltageKv),
        record,
      });
    }
    for (const span of seatedSpans) {
      if (opts.zoom != null && !voltageShownAtZoom(span.voltageKv, opts.zoom)) continue;
      const sampleM = (opts.zoom ?? 16) < 14.5 ? 96 : 24;
      const built = seatConductor(span, opts.terrain, sampleM);
      attempted += 1;
      if (!built) {
        missed += 1;
        continue;
      }
      const mid = built.centerPath[Math.floor(built.centerPath.length / 2)];
      const record = wireRecord(span, [mid[0], mid[1]]);
      records.push(record);
      coveredPaths.push(span.path);
      const color = conductorRgba(span.voltageKv);
      const glow: [number, number, number, number] = [color[0], color[1], color[2], 110];
      const lat = span.path[0]?.[1] ?? 39;
      const mpp = (156543.03392 * Math.cos((lat * Math.PI) / 180)) / 2 ** (opts.zoom ?? 16);
      // Three phases only when the camera is close enough that the spacing is
      // many pixels. At a horizon pitch a 7 px split plus a pixel-wide glow
      // reads as a ladder.
      if ((opts.zoom ?? 16) >= 16.2 && span.spacingM / mpp >= 18) {
        for (const path of built.phases) wires.push({ path, color, glow, width: 3.4, voltageKv: span.voltageKv, record });
        if (built.shield) wires.push({ path: built.shield, color, glow, width: 1.8, voltageKv: span.voltageKv, record });
      } else {
        wires.push({ path: built.centerPath, color, glow, width: 2.6, voltageKv: span.voltageKv, record });
      }
    }
  }

  const eia = opts.plantsVisible ? eiaPoints(opts.eia, opts.techOn) : [];
  if (opts.plantsVisible && techAllowed('Wind', opts.techOn)) {
    for (const turbine of opts.turbines) {
      attempted += 1;
      const seated = placeTurbinePad(turbine.lng, turbine.lat, opts.terrain, plantRgba('Wind'));
      if (!seated) {
        missed += 1;
        continue;
      }
      const z = seated.z;
      if (seated.skirt) skirts.push(seated.skirt);
      const record = turbineRecord(turbine);
      records.push(record);
      const drawable = turbine.hubHeightM != null && turbine.rotorDiameterM != null;
      turbines.push({
        base: drawable ? [turbine.lng, turbine.lat, z] : null,
        hub: drawable ? [turbine.lng, turbine.lat, z + (turbine.hubHeightM as number)] : [turbine.lng, turbine.lat, z],
        towerScale: drawable ? (turbine.hubHeightM as number) / MODEL_NATIVE_HEIGHT['turbine-tower'] : 0,
        bladeScale: drawable ? ((turbine.rotorDiameterM as number) / 2) / BLADE_NATIVE_RADIUS : 0,
        nacelleScale: drawable ? Math.min(1.8, Math.max(0.55, (turbine.rotorDiameterM as number) / 130)) : 0,
        record,
        gradeZ: seated.gradeZ,
        skirtBottom: seated.skirtBottom,
        padRing: seated.padRing,
      });
    }
  }

  if (opts.plantsVisible && techAllowed('Solar', opts.techOn)) {
    for (const array of opts.solar) {
      const record = solarRecord(array);
      records.push(record);
      const labelText = solarLabelText(array.name, array.acMw);
      solar.push({
        gid: record.id,
        rings: array.rings,
        color: '#1a2430',
        name: labelText,
        label: labelText ? solarLabelPoint(array.rings) : null,
      });
      const outer = array.rings.find((ring) => ring.length >= 4);
      if (outer) panels.push(...panelsInRing(outer, opts.terrain));
    }
  }

  if (opts.plantsVisible) {
    for (const plant of opts.plants) {
      if (plant.tech && !techAllowed(plant.tech, opts.techOn)) continue;
      const ground = seatOnTerrain(plant.centroid[0], plant.centroid[1], opts.terrain);
      if (ground == null) {
        missed += 1;
        attempted += 1;
        continue;
      }
      const match = nearestEia(plant.centroid, eia);
      const tech = plant.tech || match?.plantType || null;
      const record = plantRecord({ ...plant, tech }, match);
      records.push(record);
      footprints.push({ gid: record.id, rings: plant.rings, color: plantHex(tech) });
      if (tech === 'Wind' || tech === 'Solar') continue;
      const structures = structuresForPlant({
        id: plant.id,
        tech,
        centroid: plant.centroid,
        rings: plant.rings,
        widthM: plant.widthM,
        depthM: plant.depthM,
      }, plant.structures || []);
      for (const structure of structures) {
        if (structure.role === 'coal') continue;
        const seated = placeStructurePad(structure, opts.terrain, structureColor(structure.role, null));
        if (!seated) continue;
        const model = modelForStructure({
          role: structure.role,
          widthM: structure.widthM,
          depthM: structure.depthM,
          heightM: structure.heightM,
          coolingMethod: structure.coolingMethod,
          painted: structure.painted,
          tech,
        });
        const footprint = MODEL_FOOTPRINT[model] || { w: 20, d: 20 };
        const nativeH = MODEL_NATIVE_HEIGHT[model];
        let scaleX = structure.widthM / footprint.w;
        let scaleY = structure.depthM / footprint.d;
        let scaleZ = structure.heightM / nativeH;
        if (model === 'stack' || model === 'stack-marked' || model === 'cooling-tower' || model === 'tank') {
          const round = Math.min(scaleX, scaleY);
          scaleX = round;
          scaleY = round;
        }
        if (model === 'tank-horizontal') {
          const diameter = structure.depthM / footprint.d;
          scaleX = structure.widthM / footprint.w;
          scaleY = diameter;
          scaleZ = diameter;
        }
        plants.push({
          position: [structure.lng, structure.lat, seated.z],
          model,
          scale: [clampScale(scaleX), clampScale(scaleY), clampScale(scaleZ, 0.12, 3.2)],
          // Deck yaw 0 points model +X east. headingDeg is the bearing of that axis.
          heading: 90 - structure.headingDeg,
          color: [255, 255, 255, 255],
          record,
          gradeZ: seated.gradeZ,
          floorZ: seated.z,
          skirtBottom: seated.skirtBottom,
          padRing: seated.padRing,
          role: structure.role,
        });
        if (seated.skirt && seated.padRing) skirts.push(seated.skirt);
      }
    }
  }

  const ready = attempted === 0 || missed / attempted < 0.45;
  const zOf = (point?: [number, number, number] | null) => (point ? Math.round(point[2]) : 'x');
  const zKey = `${zOf(towers[0]?.position)}:${zOf(turbines.find((row) => row.base)?.base)}:${zOf(plants[0]?.position)}`;
  return {
    key: `${opts.bboxKey}:${towers.length}:${wires.length}:${turbines.length}:${plants.length}:${panels.length}:${zKey}`,
    ready,
    towers,
    wires,
    turbines,
    plants,
    solar,
    panels,
    footprints,
    skirts,
    coveredPaths,
    records,
  };
}

const STRUCTURE_COLOR: Record<StructureRole, [number, number, number, number]> = {
  stack: [186, 184, 176, 255],
  cooling: [168, 174, 178, 255],
  boiler: [176, 170, 158, 255],
  hall: [176, 170, 158, 255],
  coal: [42, 40, 38, 255],
  switch: [150, 154, 158, 255],
  tank: [170, 174, 178, 255],
};

function clampScale(value: number, lo = 0.2, hi = 3.4): number {
  if (!Number.isFinite(value)) return 1;
  return Math.min(hi, Math.max(lo, value));
}

function structureColor(role: StructureRole, tech: string | null): [number, number, number, number] {
  if (role === 'boiler' && (tech === 'Natural Gas' || tech === 'Oil')) return plantRgba(tech);
  return STRUCTURE_COLOR[role];
}


function techAllowed(tech: string, techOn: Record<string, boolean> | null): boolean {
  if (!techOn) return true;
  return techOn[tech] !== false;
}

function eiaPoints(collection: FeatureCollection<Point> | null | undefined, techOn: Record<string, boolean> | null): EiaPoint[] {
  const out: EiaPoint[] = [];
  for (const feature of collection?.features || []) {
    const coords = feature.geometry?.coordinates;
    if (!coords || coords.length < 2) continue;
    const props = (feature.properties || {}) as Record<string, unknown>;
    const plantType = String(props.plantType || 'Other');
    if (!techAllowed(plantType, techOn)) continue;
    out.push({
      lng: coords[0],
      lat: coords[1],
      name: String(props.name || props.Plant_Name || ''),
      capacityMW: Number(props.capacityMW) || 0,
      plantType,
    });
  }
  return out;
}

function nearestEia(at: LngLat, points: EiaPoint[]): { name?: string; capacityMW?: number; plantType?: string } | null {
  let best: EiaPoint | null = null;
  let bestM = EIA_MATCH_M;
  for (const point of points) {
    const meters = haversineM(at, [point.lng, point.lat]);
    if (meters < bestM) {
      best = point;
      bestM = meters;
    }
  }
  if (!best) return null;
  return { name: best.name, capacityMW: best.capacityMW, plantType: best.plantType };
}

export function eiaFeatureCount(collection: FeatureCollection<Point> | Feature[] | null | undefined): number {
  if (!collection) return 0;
  return Array.isArray(collection) ? collection.length : collection.features?.length || 0;
}
