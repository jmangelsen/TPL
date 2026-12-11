/**
 * Seat assembled assets on terrain. A sample the terrain cannot answer is
 * skipped, never placed at sea level.
 */

import type { Feature, FeatureCollection, Point } from 'geojson';
import { conductorRgba, plantHex, plantRgba, towerSteelRgba, voltageShownAtZoom } from './styleAdapter';
import { sagMeters, spanElevations } from './catenary';
import { plantRecord, solarRecord, towerRecord, turbineRecord, wireRecord } from './cards';
import { haversineM, offsetPolyline, resamplePolyline, type LngLat } from './geo';
import { gradePad, seatOnTerrain, squareFootprint } from '../seating';
import { BLADE_NATIVE_RADIUS, MODEL_FOOTPRINT, MODEL_NATIVE_HEIGHT, modelForStructure, type ModelKind } from './gltf';
import type { PlantDraft, SpanDraft, TowerDraft } from './assemble';
import type { GridRecord } from './records';
import type { SolarArray, WindTurbine } from './usgs';
import { panelsInRing, type SolarPanel } from './solarPanels';
import { structuresForPlant, type SiteStructure, type StructureRole } from './structures';

export type TerrainFn = (lng: number, lat: number) => number | null;

const CLEARANCE_M = 7;
const EIA_MATCH_M = 2000;

export type SeatedTower = {
  position: [number, number, number];
  model: ModelKind;
  scale: number;
  color: [number, number, number, number];
  record: GridRecord;
};

export type SeatedWire = {
  path: [number, number, number][];
  color: [number, number, number, number];
  width: number;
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
    for (const tower of opts.towers) {
      if (opts.zoom != null && !voltageShownAtZoom(tower.voltageKv, opts.zoom)) continue;
      attempted += 1;
      const z = opts.terrain(tower.lng, tower.lat);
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
        color: towerSteelRgba(tower.voltageKv),
        record,
      });
    }
    for (const span of opts.spans) {
      if (opts.zoom != null && !voltageShownAtZoom(span.voltageKv, opts.zoom)) continue;
      const built = seatSpan(span, opts.terrain);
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
      const lat = span.path[0]?.[1] ?? 39;
      const mpp = (156543.03392 * Math.cos((lat * Math.PI) / 180)) / 2 ** (opts.zoom ?? 16);
      // Three phases only when the spacing is wide enough to read as separate lines.
      if (span.spacingM / mpp >= 7) {
        for (const path of built.phases) wires.push({ path, color, width: 3.4, record });
        if (built.shield) wires.push({ path: built.shield, color, width: 1.8, record });
      } else {
        wires.push({ path: built.centerPath, color, width: 2.6, record });
      }
    }
  }

  const eia = opts.plantsVisible ? eiaPoints(opts.eia, opts.techOn) : [];
  if (opts.plantsVisible && techAllowed('Wind', opts.techOn)) {
    for (const turbine of opts.turbines) {
      attempted += 1;
      const ring = squareFootprint(turbine.lng, turbine.lat, 16);
      const graded = gradePad(ring, opts.terrain, 8, 0);
      const point = seatOnTerrain(turbine.lng, turbine.lat, opts.terrain);
      if (point == null && !graded) {
        missed += 1;
        continue;
      }
      const relief = graded ? graded.maxZ - graded.minZ : 0;
      const usePad = Boolean(graded && relief <= 1.2 && (point == null || Math.abs(point - graded.gradeZ) <= 0.85));
      const z = usePad && graded ? graded.gradeZ + 0.12 : point;
      if (z == null) {
        missed += 1;
        continue;
      }
      if (usePad && graded && graded.skirtM >= 0.35 && graded.skirtM <= 1.2) {
        skirts.push(skirtFor(ring, z, Math.min(graded.skirtM, 1), plantRgba('Wind')));
      }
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
        gradeZ: usePad ? graded?.gradeZ : undefined,
        skirtBottom: usePad ? graded?.skirtBottom : undefined,
        padRing: usePad ? ring : undefined,
      });
    }
  }

  if (opts.plantsVisible && techAllowed('Solar', opts.techOn)) {
    for (const array of opts.solar) {
      const record = solarRecord(array);
      records.push(record);
      solar.push({ gid: record.id, rings: array.rings, color: '#1a2430' });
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
        const seated = seatStructure(structure, opts.terrain);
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

function seatStructure(structure: SiteStructure, terrain: TerrainFn): {
  z: number;
  gradeZ?: number;
  skirtBottom?: number;
  padRing?: LngLat[];
  skirt: SeatedSkirt | null;
} | null {
  const wide = Math.max(structure.widthM, structure.depthM);
  const padRing = wide > 72 ? squareFootprint(structure.lng, structure.lat, 48) : structure.ring;
  const graded = gradePad(padRing, terrain, 8, 0);
  const point = seatOnTerrain(structure.lng, structure.lat, terrain);
  if (point == null && !graded) return null;
  const relief = graded ? graded.maxZ - graded.minZ : 0;
  const offPoint = graded && point != null && Math.abs(point - graded.gradeZ) > 0.85;
  if (!graded || relief > 1.2 || offPoint) {
    if (point == null) return null;
    return { z: point, gradeZ: undefined, skirtBottom: undefined, padRing: undefined, skirt: null };
  }
  const z = graded.gradeZ + 0.12;
  const skirt = graded.skirtM >= 0.35 && graded.skirtM <= 1.8
    ? skirtFor(padRing, z, Math.min(graded.skirtM, 1.4), structureColor(structure.role, null))
    : null;
  return { z, gradeZ: graded.gradeZ, skirtBottom: graded.skirtBottom, padRing, skirt };
}

function skirtFor(ring: LngLat[], padElev: number, skirtDepth: number, color: [number, number, number, number]): SeatedSkirt {
  const base = padElev - skirtDepth;
  return {
    ring: ring.map(([lng, lat]) => [lng, lat, base]),
    height: skirtDepth,
    color: [color[0], color[1], color[2], 210],
  };
}

function seatSpan(span: SpanDraft, terrain: TerrainFn): { phases: [number, number, number][][]; shield: [number, number, number][] | null; centerPath: [number, number, number][] } | null {
  const samples = resamplePolyline(span.path, 32);
  if (samples.length < 2) return null;
  const ground = sampleGround(samples, terrain);
  if (!ground) return null;
  const sag = sagMeters(span.lengthM, span.voltageKv);
  const tSamples = samples.map((coord, index) => ({ t: index / (samples.length - 1), ground: ground[index] }));
  const phaseZ = spanElevations({ samples: tSamples, h1: span.h1, h2: span.h2, spanM: span.lengthM, sagM: sag, clearanceM: CLEARANCE_M });
  const center = samples.map((coord, index) => [coord[0], coord[1], phaseZ[index]] as [number, number, number]);
  const phases = [-span.spacingM, 0, span.spacingM].map((lateral) => {
    const shifted = offsetPolyline(samples, lateral);
    return shifted.map((coord, index) => [coord[0], coord[1], phaseZ[index]] as [number, number, number]);
  });
  let shield: [number, number, number][] | null = null;
  if (span.shield1 != null && span.shield2 != null) {
    const shieldZ = spanElevations({
      samples: tSamples,
      h1: span.shield1,
      h2: span.shield2,
      spanM: span.lengthM,
      sagM: sag * 0.35,
      clearanceM: CLEARANCE_M,
    });
    shield = samples.map((coord, index) => [coord[0], coord[1], shieldZ[index]]);
  }
  return { phases, shield, centerPath: center };
}

function sampleGround(samples: LngLat[], terrain: TerrainFn): number[] | null {
  const raw = samples.map((coord) => terrain(coord[0], coord[1]));
  if (raw[0] == null || raw[raw.length - 1] == null) return null;
  const known: { index: number; z: number }[] = [];
  raw.forEach((z, index) => {
    if (z != null) known.push({ index, z });
  });
  return raw.map((z, index) => {
    if (z != null) return z;
    let prev = known[0];
    let next = known[known.length - 1];
    for (const point of known) {
      if (point.index <= index) prev = point;
      if (point.index >= index) {
        next = point;
        break;
      }
    }
    if (prev.index === next.index) return prev.z;
    const t = (index - prev.index) / (next.index - prev.index);
    return prev.z + (next.z - prev.z) * t;
  });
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
