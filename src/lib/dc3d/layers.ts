import { PathLayer, PolygonLayer, TextLayer } from '@deck.gl/layers';
import { PathStyleExtension, type PathStyleExtensionProps } from '@deck.gl/extensions';
import { SimpleMeshLayer } from '@deck.gl/mesh-layers';
import type { DcGeometryCampus, MeshInstance } from './types';
import { layoutHero } from './hero';
import { unitBoxMesh } from './mesh';
import { ringCentroid } from './geo';

export type SeatFn = (lng: number, lat: number) => number | null;

const HALL = [176, 190, 204, 235] as [number, number, number, number];
const HALL_LINE = [232, 238, 244, 180] as [number, number, number, number];
const YARD = [64, 78, 70, 210] as [number, number, number, number];
const PAD = [42, 48, 56, 160] as [number, number, number, number];
const COOL = [214, 224, 232, 245] as [number, number, number, number];
const GEN = [58, 64, 74, 245] as [number, number, number, number];
const XFMR = [120, 132, 118, 245] as [number, number, number, number];
const TIE = [232, 184, 74, 230] as [number, number, number, number];

const MESH = unitBoxMesh();

const MATERIAL = {
  ambient: 0.72,
  diffuse: 0.45,
  shininess: 12,
  specularColor: [180, 190, 200] as [number, number, number],
};

function zOf(seat: SeatFn, lng: number, lat: number, offset = 0): number {
  const z = seat(lng, lat);
  return (z == null || !Number.isFinite(z) ? 0 : z) + offset;
}

function seatRing(seat: SeatFn, ring: [number, number][], offset = 0): [number, number, number][] {
  return ring.map(([lng, lat]) => [lng, lat, zOf(seat, lng, lat, offset)]);
}

interface HallDatum {
  campusId: string;
  polygon: [number, number, number][];
  heightM: number;
}

interface YardDatum {
  campusId: string;
  polygon: [number, number, number][];
  heightM: number;
  color: [number, number, number, number];
}

function squareAround(lng: number, lat: number, halfM: number): [number, number][] {
  const m = 111320 * Math.cos((lat * Math.PI) / 180);
  const dLng = halfM / m;
  const dLat = halfM / 111320;
  return [
    [lng - dLng, lat - dLat],
    [lng + dLng, lat - dLat],
    [lng + dLng, lat + dLat],
    [lng - dLng, lat + dLat],
    [lng - dLng, lat - dLat],
  ];
}

function seatInstances(seat: SeatFn, rows: MeshInstance[]): MeshInstance[] {
  return rows.map((row) => ({
    ...row,
    position: [row.position[0], row.position[1], zOf(seat, row.position[0], row.position[1], row.zOffset)],
  }));
}

/** How many terrain samples missed. The caller hides the model until tiles arrive. */
export function terrainMisses(campuses: DcGeometryCampus[], seat: SeatFn): { missed: number; total: number } {
  let missed = 0;
  let total = 0;
  for (const campus of campuses) {
    for (const b of campus.buildings) {
      const c = ringCentroid(b.ring);
      total += 1;
      const z = seat(c[0], c[1]);
      if (z == null || !Number.isFinite(z)) missed += 1;
    }
  }
  return { missed, total };
}

export function dc3dLayers(campuses: DcGeometryCampus[], seat: SeatFn) {
  const halls: HallDatum[] = [];
  const yards: YardDatum[] = [];
  const cooling: MeshInstance[] = [];
  const generators: MeshInstance[] = [];
  const transformers: MeshInstance[] = [];
  const confirmed: { campusId: string; path: [number, number, number][] }[] = [];
  const inferred: { campusId: string; path: [number, number, number][]; label: [number, number, number] }[] = [];

  for (const campus of campuses) {
    const hero = layoutHero(campus);
    cooling.push(...seatInstances(seat, hero.cooling));
    generators.push(...seatInstances(seat, hero.generators));
    transformers.push(...seatInstances(seat, hero.transformers));

    if (campus.outline?.ring?.length) {
      yards.push({
        campusId: campus.id,
        polygon: seatRing(seat, campus.outline.ring, 0),
        heightM: 0.6,
        color: PAD,
      });
    }
    for (const building of campus.buildings) {
      if (building.ring.length < 4) continue;
      halls.push({
        campusId: campus.id,
        polygon: seatRing(seat, building.ring, 0),
        heightM: building.heightM,
      });
    }
    const sub = campus.substation;
    if (sub?.ring && sub.ring.length >= 4) {
      yards.push({
        campusId: campus.id,
        polygon: seatRing(seat, sub.ring, 0),
        heightM: 3.2,
        color: YARD,
      });
    } else if (sub) {
      yards.push({
        campusId: campus.id,
        polygon: seatRing(seat, squareAround(sub.lng, sub.lat, 28), 0),
        heightM: 0.8,
        color: YARD,
      });
    }
    const path = campus.tie?.path;
    if (path && path.length >= 2 && campus.tie.status !== 'unmapped') {
      const seated = path.map(([lng, lat]) => [lng, lat, zOf(seat, lng, lat, 1.2)] as [number, number, number]);
      if (campus.tie.status === 'confirmed') confirmed.push({ campusId: campus.id, path: seated });
      else {
        const a = path[0];
        const b = path[path.length - 1];
        const mid: [number, number] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        inferred.push({
          campusId: campus.id,
          path: seated,
          label: [mid[0], mid[1], zOf(seat, mid[0], mid[1], 12)],
        });
      }
    }
  }

  const mesh = (id: string, data: MeshInstance[], color: [number, number, number, number]) =>
    new SimpleMeshLayer<MeshInstance>({
      id,
      data,
      mesh: MESH,
      pickable: true,
      material: MATERIAL,
      getPosition: (d) => d.position,
      getScale: (d) => d.scale,
      getOrientation: (d) => d.orientation,
      getColor: color,
    });

  return [
    new PolygonLayer<YardDatum>({
      id: 'dc3d-yards',
      data: yards,
      pickable: true,
      extruded: true,
      filled: true,
      stroked: false,
      wireframe: false,
      getPolygon: (d) => d.polygon,
      getElevation: (d) => d.heightM,
      getFillColor: (d) => d.color,
      material: MATERIAL,
    }),
    new PolygonLayer<HallDatum>({
      id: 'dc3d-halls',
      data: halls,
      pickable: true,
      extruded: true,
      filled: true,
      stroked: true,
      wireframe: false,
      getPolygon: (d) => d.polygon,
      getElevation: (d) => d.heightM,
      getFillColor: HALL,
      getLineColor: HALL_LINE,
      lineWidthMinPixels: 1,
      material: MATERIAL,
    }),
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
      // PathStyleExtension adds these props; they are not on PathLayer's own type.
      ...( {
        getDashArray: [3, 2] as [number, number],
        dashJustified: true,
      } satisfies PathStyleExtensionProps ),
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
      outlineWidth: 3,
      outlineColor: [8, 10, 14, 220],
      billboard: true,
    }),
  ];
}

export const DC3D_PICK_LAYER_IDS = ['dc3d-halls', 'dc3d-yards', 'dc3d-cooling', 'dc3d-generators', 'dc3d-transformers', 'dc3d-tie-confirmed', 'dc3d-tie-inferred'];
