/**
 * Seat assembled assets on terrain. A sample the terrain cannot answer is
 * skipped, never placed at sea level.
 */

import type { Feature, FeatureCollection, Point } from 'geojson';
import { plantHex, plantRgba, voltageRgba, voltageShownAtZoom } from './styleAdapter';
import { sagMeters, spanElevations } from './catenary';
import { plantRecord, solarRecord, towerRecord, turbineRecord, wireRecord } from './cards';
import { haversineM, offsetPolyline, resamplePolyline, type LngLat } from './geo';
import { bufferRing, gradePad, seatFootprint, seatOnTerrain, squareFootprint } from '../seating';
import { BLADE_NATIVE_RADIUS, MODEL_NATIVE_HEIGHT, type ModelKind } from './gltf';
import type { PlantDraft, PlantModelKind, SpanDraft, TowerDraft } from './assemble';
import type { GridRecord } from './records';
import type { SolarArray, WindTurbine } from './usgs';
import { voltageColor } from './voltage';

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
  model: PlantModelKind;
  scale: number;
  color: [number, number, number, number];
  record: GridRecord;
  /** Cut/fill elevation of the footprint, in drawn-mesh meters. */
  gradeZ?: number;
  floorZ?: number;
  skirtBottom?: number;
  padRing?: LngLat[];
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
  footprints: DrapePolygon[];
  skirts: SeatedSkirt[];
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
  const footprints: DrapePolygon[] = [];
  const skirts: SeatedSkirt[] = [];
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
        color: voltageRgba(tower.voltageKv, 255),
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
      const color = voltageColor(span.voltageKv);
      for (const path of built.phases) wires.push({ path, color, width: 2, record });
      if (built.shield) wires.push({ path: built.shield, color: voltageColor(span.voltageKv), width: 1.4, record });
    }
  }

  const eia = opts.plantsVisible ? eiaPoints(opts.eia, opts.techOn) : [];
  if (opts.plantsVisible && techAllowed('Wind', opts.techOn)) {
    for (const turbine of opts.turbines) {
      attempted += 1;
      const ring = squareFootprint(turbine.lng, turbine.lat, 16);
      const seated = seatFootprint(ring, opts.terrain);
      if (!seated) {
        missed += 1;
        continue;
      }
      const graded = gradePad(ring, opts.terrain, 10, 0);
      const z = seated.padElev;
      if (seated.skirtDepth > 0) {
        skirts.push(skirtFor(ring, seated.padElev, seated.skirtDepth, plantRgba('Wind')));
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
        gradeZ: graded?.gradeZ,
        skirtBottom: graded?.skirtBottom,
        padRing: ring,
      });
    }
  }

  if (opts.plantsVisible && techAllowed('Solar', opts.techOn)) {
    for (const array of opts.solar) {
      const record = solarRecord(array);
      records.push(record);
      solar.push({ gid: record.id, rings: array.rings, color: plantHex('Solar') });
    }
  }

  if (opts.plantsVisible) {
    for (const plant of opts.plants) {
      if (plant.tech && !techAllowed(plant.tech, opts.techOn)) continue;
      if (plant.tech === 'Wind' || plant.tech === 'Solar') {
        // Turbines and arrays come from USWTDB / USPVDB. The OSM polygon is only a footprint.
      }
      attempted += 1;
      const ring = plant.rings.find((row) => row.length >= 4) ?? (plant.rings[0]?.length >= 3 ? plant.rings[0] : undefined);
      const seated = ring ? seatFootprint(ring, opts.terrain) : null;
      const graded = ring ? gradePad(ring, opts.terrain, 10, 0) : null;
      const z = seated?.padElev ?? seatOnTerrain(plant.centroid[0], plant.centroid[1], opts.terrain);
      if (z == null) {
        missed += 1;
        continue;
      }
      const match = nearestEia(plant.centroid, eia);
      const record = plantRecord(plant, match);
      records.push(record);
      const color = plantHex(plant.tech);
      footprints.push({ gid: record.id, rings: plant.rings, color });
      if (plant.model && plant.tech !== 'Wind' && plant.tech !== 'Solar') {
        const shorter = Math.min(plant.widthM, plant.depthM);
        const scale = Math.min(1.35, Math.max(0.4, shorter / 280));
        const padRing = ring ? bufferRing(ring, 4) : undefined;
        plants.push({
          position: [plant.centroid[0], plant.centroid[1], z],
          model: plant.model,
          scale,
          color: plantRgba(plant.tech),
          record,
          gradeZ: graded?.gradeZ,
          floorZ: graded?.floorZ ?? z,
          skirtBottom: graded?.skirtBottom,
          padRing,
        });
        if (seated && padRing && seated.skirtDepth > 0) {
          skirts.push(skirtFor(padRing, seated.padElev, seated.skirtDepth, plantRgba(plant.tech)));
        }
      }
    }
  }

  const ready = attempted === 0 || missed / attempted < 0.45;
  const zOf = (point?: [number, number, number] | null) => (point ? Math.round(point[2]) : 'x');
  const zKey = `${zOf(towers[0]?.position)}:${zOf(turbines.find((row) => row.base)?.base)}:${zOf(plants[0]?.position)}`;
  return {
    key: `${opts.bboxKey}:${towers.length}:${wires.length}:${turbines.length}:${plants.length}:${solar.length}:${zKey}`,
    ready,
    towers,
    wires,
    turbines,
    plants,
    solar,
    footprints,
    skirts,
    records,
  };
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
