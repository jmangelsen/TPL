import { PathLayer, PolygonLayer, TextLayer } from '@deck.gl/layers';
import { PathStyleExtension, type PathStyleExtensionProps } from '@deck.gl/extensions';
import { SimpleMeshLayer } from '@deck.gl/mesh-layers';
import type { Layer } from '@deck.gl/core';
import type { DcGeometryCampus, MeshInstance } from './types';
import { layoutHero } from './hero';
import { unitBoxMesh } from './mesh';
import { pointInRing, ringCentroid } from './geo';
import {
  bufferRing,
  gradePad,
  measurePad,
  seatOnTerrain,
  squareRing,
  STANDARD_MATERIAL,
  type GradedPad,
  type LngLat,
  type TerrainFn,
} from '../seating';

export type SeatFn = TerrainFn;

const WALL = [164, 174, 184, 255] as [number, number, number, number];
const ROOF = [206, 214, 220, 255] as [number, number, number, number];
const EDGE = [62, 70, 80, 255] as [number, number, number, number];
const SKIRT = [112, 120, 128, 255] as [number, number, number, number];
const YARD = [132, 140, 130, 255] as [number, number, number, number];
const COOL = [226, 232, 236, 255] as [number, number, number, number];
const GEN = [74, 80, 88, 255] as [number, number, number, number];
const XFMR = [138, 146, 128, 255] as [number, number, number, number];
const TIE = [232, 184, 74, 230] as [number, number, number, number];

const ROOF_THICK_M = 0.45;
const YARD_THICK_M = 0.55;
const MESH = unitBoxMesh();

interface Slab {
  campusId: string;
  polygon: [number, number, number][];
  heightM: number;
  color: [number, number, number, number];
  line?: [number, number, number, number];
}

export type CampusFit = {
  id: string;
  terrainAboveRoofM: number;
  gapM: number;
  reliefM: number;
  slabs: number;
};

export type Dc3dBuild = {
  layers: Layer[];
  /** Median elevation is in drawn meters. The caller converts to real meters for the DEM patch. */
  pads: { id: string; ring: LngLat[]; gradeZ: number }[];
  sites: { id: string; ring: LngLat[] }[];
  fit: CampusFit[];
};

function flat(ring: LngLat[], z: number): [number, number, number][] {
  const out = ring.map(([lng, lat]) => [lng, lat, z] as [number, number, number]);
  const first = out[0];
  const last = out[out.length - 1];
  if (!last || first[0] !== last[0] || first[1] !== last[1]) out.push([first[0], first[1], z]);
  return out;
}

function skirtSlab(campusId: string, ring: LngLat[], pad: GradedPad, color: [number, number, number, number]): Slab {
  return {
    campusId,
    polygon: flat(ring, pad.skirtBottom),
    heightM: Math.max(0.3, pad.floorZ - pad.skirtBottom),
    color,
  };
}

function topSlab(
  campusId: string,
  ring: LngLat[],
  baseZ: number,
  heightM: number,
  color: [number, number, number, number],
  line?: [number, number, number, number],
): Slab {
  return { campusId, polygon: flat(ring, baseZ), heightM, color, line };
}

function yardRing(points: LngLat[]): LngLat[] | null {
  if (!points.length) return null;
  const origin = points[0];
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [lng, lat] of points) {
    const dx = (lng - origin[0]) * 111320 * Math.cos((origin[1] * Math.PI) / 180);
    const dy = (lat - origin[1]) * 111320;
    minX = Math.min(minX, dx);
    maxX = Math.max(maxX, dx);
    minY = Math.min(minY, dy);
    maxY = Math.max(maxY, dy);
  }
  const pad = 8;
  const west = origin[0] + (minX - pad) / (111320 * Math.cos((origin[1] * Math.PI) / 180));
  const east = origin[0] + (maxX + pad) / (111320 * Math.cos((origin[1] * Math.PI) / 180));
  const south = origin[1] + (minY - pad) / 111320;
  const north = origin[1] + (maxY + pad) / 111320;
  return [[west, south], [east, south], [east, north], [west, north], [west, south]];
}

function place(row: MeshInstance, z: number): MeshInstance {
  return { ...row, position: [row.position[0], row.position[1], z], zOffset: 0 };
}

/** How many terrain samples missed. The caller hides the model until tiles arrive. */
export function terrainMisses(campuses: DcGeometryCampus[], seat: SeatFn): { missed: number; total: number } {
  let missed = 0;
  let total = 0;
  for (const campus of campuses) {
    for (const building of campus.buildings) {
      const c = ringCentroid(building.ring);
      total += 1;
      const z = seat(c[0], c[1]);
      if (z == null || !Number.isFinite(z)) missed += 1;
    }
  }
  return { missed, total };
}

export function dc3dLayers(campuses: DcGeometryCampus[], seat: SeatFn): Dc3dBuild {
  const skirts: Slab[] = [];
  const halls: Slab[] = [];
  const roofs: Slab[] = [];
  const yards: Slab[] = [];
  const cooling: MeshInstance[] = [];
  const generators: MeshInstance[] = [];
  const transformers: MeshInstance[] = [];
  const confirmed: { campusId: string; path: [number, number, number][] }[] = [];
  const inferred: { campusId: string; path: [number, number, number][]; label: [number, number, number] }[] = [];
  const pads: Dc3dBuild['pads'] = [];
  const sites: Dc3dBuild['sites'] = [];
  const fit: CampusFit[] = [];

  for (const campus of campuses) {
    const hero = layoutHero(campus);
    const hallPads: { ring: LngLat[]; pad: GradedPad; heightM: number }[] = [];
    let above = -Infinity;
    let gap = 0;
    let relief = 0;
    let slabs = 0;

    if (campus.outline?.ring && campus.outline.ring.length >= 4) {
      sites.push({ id: campus.id, ring: campus.outline.ring });
    }

    for (const building of campus.buildings) {
      if (building.ring.length < 4) continue;
      const pad = gradePad(building.ring, seat, 10);
      if (!pad) continue;
      hallPads.push({ ring: building.ring, pad, heightM: building.heightM });
      const roofZ = pad.floorZ + building.heightM;
      skirts.push(skirtSlab(campus.id, building.ring, pad, SKIRT));
      halls.push(topSlab(campus.id, building.ring, pad.floorZ, building.heightM, WALL, EDGE));
      roofs.push(topSlab(campus.id, building.ring, roofZ - 0.08, ROOF_THICK_M, ROOF));
      pads.push({ id: `${campus.id}:hall:${pads.length}`, ring: bufferRing(building.ring, 6), gradeZ: pad.gradeZ });
      const roofTop = roofZ - 0.08 + ROOF_THICK_M;
      const measured = measurePad(building.ring, seat, pad.floorZ, roofTop, pad.skirtBottom, 9);
      if (measured) {
        above = Math.max(above, measured.terrainAboveRoofM);
        gap = Math.max(gap, measured.gapM);
        relief = Math.max(relief, measured.reliefM);
      }
      slabs += 1;
    }

    const genRing = yardRing(hero.generators.map((row) => [row.position[0], row.position[1]]));
    const genPad = genRing ? gradePad(genRing, seat, 12) : null;
    if (genRing && genPad) {
      skirts.push(skirtSlab(campus.id, genRing, genPad, SKIRT));
      yards.push(topSlab(campus.id, genRing, genPad.floorZ, YARD_THICK_M, YARD));
      pads.push({ id: `${campus.id}:gens`, ring: bufferRing(genRing, 4), gradeZ: genPad.gradeZ });
      slabs += 1;
    }

    const sub = campus.substation;
    let subRing: LngLat[] | null = null;
    if (sub?.ring && sub.ring.length >= 4) subRing = sub.ring;
    else if (sub) subRing = squareRing(sub.lng, sub.lat, 28);
    const subPad = subRing ? gradePad(subRing, seat, 10) : null;
    if (subRing && subPad) {
      skirts.push(skirtSlab(campus.id, subRing, subPad, SKIRT));
      yards.push(topSlab(campus.id, subRing, subPad.floorZ, YARD_THICK_M, YARD));
      pads.push({ id: `${campus.id}:sub`, ring: bufferRing(subRing, 4), gradeZ: subPad.gradeZ });
      slabs += 1;
    }

    for (const row of hero.cooling) {
      const hall = hallPads.find((item) => pointInRing(row.position[0], row.position[1], item.ring));
      if (row.zOffset > 0 && hall) {
        cooling.push(place(row, hall.pad.floorZ + row.zOffset + ROOF_THICK_M));
        continue;
      }
      const square = squareRing(row.position[0], row.position[1], 10);
      const local = gradePad(square, seat, 8);
      if (!local) continue;
      cooling.push(place(row, local.floorZ));
      pads.push({ id: `${campus.id}:cool:${pads.length}`, ring: square, gradeZ: local.gradeZ });
    }
    for (const row of hero.generators) {
      const z = genPad ? genPad.floorZ + YARD_THICK_M : seatOnTerrain(row.position[0], row.position[1], seat, PAD_LIFT);
      if (z == null) continue;
      generators.push(place(row, z));
    }
    for (const row of hero.transformers) {
      const z = subPad ? subPad.floorZ + YARD_THICK_M : seatOnTerrain(row.position[0], row.position[1], seat, PAD_LIFT);
      if (z == null) continue;
      transformers.push(place(row, z));
    }

    const path = campus.tie?.path;
    if (path && path.length >= 2 && campus.tie.status !== 'unmapped') {
      const seated = path.flatMap(([lng, lat]) => {
        const z = seatOnTerrain(lng, lat, seat, 1.2);
        return z == null ? [] : [[lng, lat, z] as [number, number, number]];
      });
      if (seated.length >= 2) {
        if (campus.tie.status === 'confirmed') confirmed.push({ campusId: campus.id, path: seated });
        else {
          const a = path[0];
          const b = path[path.length - 1];
          const mid: LngLat = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
          const labelZ = seatOnTerrain(mid[0], mid[1], seat, 12) ?? 12;
          inferred.push({ campusId: campus.id, path: seated, label: [mid[0], mid[1], labelZ] });
        }
      }
    }

    if (slabs) {
      fit.push({
        id: campus.id,
        terrainAboveRoofM: Number.isFinite(above) ? above : 0,
        gapM: gap,
        reliefM: relief,
        slabs,
      });
    }
  }

  const mesh = (id: string, data: MeshInstance[], color: [number, number, number, number]) =>
    new SimpleMeshLayer<MeshInstance>({
      id,
      data,
      mesh: MESH,
      pickable: true,
      material: STANDARD_MATERIAL,
      getPosition: (d) => d.position,
      getScale: (d) => d.scale,
      getOrientation: (d) => d.orientation,
      getColor: color,
    });

  const slabLayer = (id: string, data: Slab[], stroked: boolean) =>
    new PolygonLayer<Slab>({
      id,
      data,
      pickable: true,
      extruded: true,
      filled: true,
      stroked,
      wireframe: false,
      getPolygon: (d) => d.polygon,
      getElevation: (d) => d.heightM,
      getFillColor: (d) => d.color,
      getLineColor: (d) => d.line ?? EDGE,
      lineWidthMinPixels: 1,
      material: STANDARD_MATERIAL,
    });

  return {
    layers: [
      slabLayer('dc3d-skirts', skirts, false),
      slabLayer('dc3d-yards', yards, false),
      slabLayer('dc3d-halls', halls, true),
      slabLayer('dc3d-roofs', roofs, false),
      mesh('dc3d-cooling', cooling, COOL),
      mesh('dc3d-generators', generators, GEN),
      mesh('dc3d-transformers', transformers, XFMR),
      new PathLayer<{ campusId: string; path: [number, number, number][] }>({
        id: 'dc3d-tie-confirmed',
        data: confirmed,
        pickable: true,
        getPath: (d) => d.path,
        getColor: TIE,
        getWidth: 5,
        widthUnits: 'pixels',
        widthMinPixels: 3,
        capRounded: true,
      }),
      new PathLayer<{ campusId: string; path: [number, number, number][] }>({
        id: 'dc3d-tie-inferred',
        data: inferred,
        pickable: true,
        getPath: (d) => d.path,
        getColor: TIE,
        getWidth: 4,
        widthUnits: 'pixels',
        widthMinPixels: 2,
        extensions: [new PathStyleExtension({ dash: true })],
        ...({
          getDashArray: [3, 2] as [number, number],
          dashJustified: true,
        } satisfies PathStyleExtensionProps),
      }),
      new TextLayer<{ label: [number, number, number] }>({
        id: 'dc3d-tie-label',
        data: inferred,
        pickable: false,
        getPosition: (d) => d.label,
        getText: () => 'inferred',
        getSize: 13,
        getColor: [232, 184, 74, 255],
        getTextAnchor: 'middle',
        getAlignmentBaseline: 'center',
        fontFamily: 'Noto Sans, sans-serif',
        fontWeight: 700,
        fontSettings: { sdf: true },
        outlineWidth: 3,
        outlineColor: [8, 10, 14, 220],
        billboard: true,
      }),
    ],
    pads,
    sites,
    fit,
  };
}

const PAD_LIFT = 0.2;

export const DC3D_PICK_LAYER_IDS = [
  'dc3d-halls',
  'dc3d-roofs',
  'dc3d-yards',
  'dc3d-skirts',
  'dc3d-cooling',
  'dc3d-generators',
  'dc3d-transformers',
  'dc3d-tie-confirmed',
  'dc3d-tie-inferred',
];
