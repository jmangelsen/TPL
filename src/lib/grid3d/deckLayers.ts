import type { Layer } from '@deck.gl/core';
import { PathLayer, PolygonLayer, ScatterplotLayer } from '@deck.gl/layers';
import { ScenegraphLayer, SimpleMeshLayer } from '@deck.gl/mesh-layers';
import { GRID3D_LAYER_IDS } from './ids';
import { buildModelMesh, modelAsset, type ModelKind } from './gltf';
import { markStaysLocal, towerMarks } from './towerMark';
import { detailFade } from './lod';
import { plantRgba, plantShadeRgba } from './styleAdapter';
import { STANDARD_MATERIAL } from '../seating';

/** Phong response for plant meshes. Ambient is above the campus default so a low sun still shows the wall color. */
const PLANT_MATERIAL = {
  ambient: 0.46,
  diffuse: 0.72,
  shininess: 22,
  specularColor: [180, 186, 194] as [number, number, number],
};
import { panelMesh } from './solarPanels';
import type { GridRecord } from './records';
import type { SeatedPlant, SeatedScene, SeatedTower, SeatedTurbine, SeatedWire } from './scene';

type Pickable = { record: GridRecord };

const PLANT_LAYER: Partial<Record<ModelKind, string>> = {
  'cooling-tower': GRID3D_LAYER_IDS.plantCooling,
  'cooling-cell': GRID3D_LAYER_IDS.plantCoolingCell,
  'cooling-bank': GRID3D_LAYER_IDS.plantCoolingBank,
  'gas-hall': GRID3D_LAYER_IDS.plantGas,
  dam: GRID3D_LAYER_IDS.plantDam,
  battery: GRID3D_LAYER_IDS.plantBattery,
  hall: GRID3D_LAYER_IDS.plantHall,
  stack: GRID3D_LAYER_IDS.plantStack,
  'stack-marked': GRID3D_LAYER_IDS.plantStackMarked,
  boiler: GRID3D_LAYER_IDS.plantBoiler,
  coal: GRID3D_LAYER_IDS.plantCoal,
  switch: GRID3D_LAYER_IDS.plantSwitch,
  tank: GRID3D_LAYER_IDS.plantTank,
  'tank-horizontal': GRID3D_LAYER_IDS.plantTankHorizontal,
};

const plantMeshes = new Map<string, ReturnType<typeof meshFromKind>>();

export type PlantPalette = 'analysis' | 'realistic';

/**
 * Analysis keeps roof and concrete vertices, which are already neutral, so the
 * day sun specular on those faces does not change. Warmer siding is pulled
 * toward gray.
 */
function analysisColors(colors: ArrayLike<number>): Float32Array {
  const out = new Float32Array(colors.length);
  for (let i = 0; i < colors.length; i += 3) {
    const r = colors[i];
    const g = colors[i + 1];
    const b = colors[i + 2];
    if (r - b < 0.05) {
      out[i] = r;
      out[i + 1] = g;
      out[i + 2] = b;
      continue;
    }
    const luma = r * 0.3 + g * 0.59 + b * 0.11;
    const mix = 0.48;
    out[i] = r * (1 - mix) + luma * mix;
    out[i + 1] = g * (1 - mix) + luma * mix;
    out[i + 2] = b * (1 - mix) + luma * mix;
  }
  return out;
}

function meshFromKind(kind: ModelKind) {
  const mesh = buildModelMesh(kind);
  return {
    attributes: {
      POSITION: { value: mesh.positions, size: 3 },
      NORMAL: { value: mesh.normals, size: 3 },
      COLOR_0: { value: mesh.colors, size: 3 },
    },
    indices: { value: mesh.indices, size: 1 },
  };
}

function plantMesh(kind: ModelKind, palette: PlantPalette) {
  const key = `${palette}:${kind}`;
  const cached = plantMeshes.get(key);
  if (cached) return cached;
  const mesh = meshFromKind(kind);
  const stored = palette === 'analysis'
    ? {
      attributes: {
        ...mesh.attributes,
        COLOR_0: { value: analysisColors(mesh.attributes.COLOR_0.value as ArrayLike<number>), size: 3 },
      },
      indices: mesh.indices,
    }
    : mesh;
  plantMeshes.set(key, stored);
  return stored;
}

/** World meters for a span. Pixel floors made the far end a wide band. */
export function conductorWorldMeters(weight: number): number {
  if (!Number.isFinite(weight) || weight <= 0) return 0.7;
  return Math.min(1.6, Math.max(0.45, weight * 0.38));
}

function wirePath(row: SeatedWire): [number, number, number][] {
  return row.path;
}

function wireColor(row: SeatedWire): [number, number, number, number] {
  return row.color;
}

function wireGlowColor(row: SeatedWire): [number, number, number, number] {
  return row.glow;
}

const PANEL_MESH = (() => {
  const mesh = panelMesh();
  return {
    attributes: {
      POSITION: { value: mesh.positions, size: 3 },
      NORMAL: { value: mesh.normals, size: 3 },
    },
    indices: { value: mesh.indices, size: 1 },
  };
})();

/** Screen pixels for a conductor whose width is given in meters. Clamped so a close view stays a line, not a band. */
export function conductorPixels(widthM: number, lat: number, zoom: number): number {
  const mpp = (156543.03392 * Math.cos((lat * Math.PI) / 180)) / 2 ** zoom;
  if (!Number.isFinite(mpp) || mpp <= 0) return 2;
  return Math.min(5, Math.max(1.8, widthM / mpp));
}

const towerPosition = (row: SeatedTower) => row.position;

/** Mapped height only. Readability is contrast and member weight, not a screen-size boost. */
function towerScale(row: SeatedTower): [number, number, number] {
  return [row.scale, row.scale, row.scale];
}
const towerColor = (row: SeatedTower) => row.color;
const towerOrientation = (row: SeatedTower): [number, number, number] => [0, row.heading, 0];
const wireGlowWidth = (row: SeatedWire) => conductorWorldMeters(row.width) * 1.4;
const wireMeterWidth = (row: SeatedWire) => conductorWorldMeters(row.width);

export function staticGridLayers(scene: SeatedScene, zoom = 16, palette: PlantPalette = 'analysis'): Layer[] {
  const fade = detailFade(zoom);
  const layers: Layer[] = [];
  if (scene.skirts.length) {
    layers.push(new PolygonLayer({
      id: GRID3D_LAYER_IDS.skirt,
      data: scene.skirts,
      extruded: true,
      filled: true,
      stroked: false,
      wireframe: false,
      material: STANDARD_MATERIAL,
      getPolygon: (row) => row.ring,
      getElevation: (row) => row.height,
      getFillColor: (row) => row.color,
      pickable: false,
    }));
  }
  const byKind = new Map<ModelKind, SeatedTower[]>();
  for (const tower of scene.towers) {
    const list = byKind.get(tower.model) || [];
    list.push(tower);
    byKind.set(tower.model, list);
  }
  const towerLayerId: Partial<Record<ModelKind, string>> = {
    lattice: GRID3D_LAYER_IDS.towerLattice,
    monopole: GRID3D_LAYER_IDS.towerMonopole,
    'h-frame': GRID3D_LAYER_IDS.towerHframe,
  };
  // Billboard member lines keep a far tower readable. Once the 3D model is
  // large enough to read, the same strokes draw a second flat tower on top of it.
  const marks = zoom >= 14
    ? []
    : scene.towers.flatMap((tower) => towerMarks(tower).filter(markStaysLocal).map((path) => ({ path, color: tower.color })));
  if (marks.length) {
    layers.push(new PathLayer<{ path: [number, number, number][]; color: [number, number, number, number] }>({
      id: 'tpl-grid3d-tower-mark',
      data: marks,
      pickable: false,
      billboard: true,
      widthUnits: 'pixels',
        widthMinPixels: 2.6,
        widthMaxPixels: 3.4,
        getPath: (row) => row.path,
        getColor: () => [168, 174, 182, 230],
        getWidth: 2.8,
      opacity: fade,
    }));
  }
  for (const [kind, rows] of byKind) {
    const id = towerLayerId[kind];
    if (!id || !rows.length) continue;
    layers.push(modelLayer(id, kind, rows, {
      getPosition: towerPosition,
      getScale: towerScale,
      getColor: towerColor,
      getOrientation: towerOrientation,
      opacity: fade,
      lighting: 'flat',
    }));
  }

  if (scene.wires.length) {
    const lat = scene.wires[0]?.path[0]?.[1] ?? 39;
    const widthScale = Math.cos((lat * Math.PI) / 180);
    if (zoom >= 15.5) {
      layers.push(new PathLayer<SeatedWire>({
        id: GRID3D_LAYER_IDS.wireGlow,
        data: scene.wires,
        pickable: false,
        billboard: true,
        jointRounded: false,
        capRounded: false,
        widthUnits: 'meters',
        widthScale,
        widthMinPixels: 1.2,
        widthMaxPixels: 3.2,
        getPath: wirePath,
        getColor: wireGlowColor,
        getWidth: wireGlowWidth,
        opacity: fade,
        updateTriggers: { getWidth: zoom },
      }));
    }
    layers.push(new PathLayer<SeatedWire>({
      id: GRID3D_LAYER_IDS.wire,
      data: scene.wires,
      pickable: true,
      billboard: true,
      jointRounded: false,
      capRounded: false,
      widthUnits: 'meters',
      widthScale,
      widthMinPixels: 2.2,
      widthMaxPixels: 3.6,
      getPath: wirePath,
      getColor: wireColor,
      getWidth: wireMeterWidth,
      opacity: fade,
      updateTriggers: { getWidth: zoom },
    }));
  }

  if (scene.panels.length) {
    layers.push(new SimpleMeshLayer({
      id: GRID3D_LAYER_IDS.solarPanels,
      data: scene.panels,
      mesh: PANEL_MESH,
      pickable: false,
      material: {
        ambient: 0.62,
        diffuse: 0.55,
        shininess: 46,
        specularColor: [160, 178, 196],
      },
      getPosition: (row) => row.position,
      getScale: (row) => [row.lengthM, 1, 1],
      getColor: [52, 68, 84, 255],
      getOrientation: [0, 0, 0],
    }));
  }

  const drawn = scene.turbines.filter((row) => row.base && row.towerScale > 0);
  const markers = scene.turbines.filter((row) => !row.base && row.hub);
  if (drawn.length) {
    layers.push(modelLayer(GRID3D_LAYER_IDS.turbineTower, 'turbine-tower', drawn, {
      getPosition: (row: SeatedTurbine) => row.base as [number, number, number],
      getScale: (row: SeatedTurbine) => [row.towerScale, row.towerScale, row.towerScale],
      getColor: plantRgba('Wind'),
      getOrientation: [0, 0, 0],
    }));
    layers.push(modelLayer(GRID3D_LAYER_IDS.turbineNacelle, 'turbine-nacelle', drawn, {
      getPosition: (row: SeatedTurbine) => row.hub as [number, number, number],
      getScale: (row: SeatedTurbine) => [row.nacelleScale, row.nacelleScale, row.nacelleScale],
      getColor: plantRgba('Wind'),
      getOrientation: [0, 0, 0],
    }));
  }
  if (markers.length) {
    layers.push(new ScatterplotLayer<SeatedTurbine>({
      id: GRID3D_LAYER_IDS.turbineMarker,
      data: markers,
      pickable: true,
      stroked: true,
      filled: true,
      radiusUnits: 'pixels',
      getPosition: (row) => row.hub as [number, number, number],
      getRadius: 7,
      getFillColor: [46, 245, 222, 220],
      getLineColor: [255, 255, 255, 180],
      getLineWidth: 1,
      lineWidthUnits: 'pixels',
    }));
  }

  const plantsByModel = new Map<SeatedPlant['model'], SeatedPlant[]>();
  for (const plant of scene.plants) {
    const list = plantsByModel.get(plant.model) || [];
    list.push(plant);
    plantsByModel.set(plant.model, list);
  }
  for (const [model, rows] of plantsByModel) {
    const id = PLANT_LAYER[model];
    if (!id) continue;
    layers.push(new SimpleMeshLayer<SeatedPlant>({
      id,
      data: rows,
      mesh: plantMesh(model, palette),
      pickable: true,
      // The shared day ambient is about 0.28. A higher material ambient keeps
      // shaded siding and roofs in the gray range instead of dropping to black.
      material: PLANT_MATERIAL,
      getPosition: (row) => row.position,
      getScale: (row) => row.scale,
      // Vertex colors carry siding, roof, and concrete. White leaves them intact.
      getColor: [255, 255, 255, 255],
      getOrientation: (row) => [0, row.heading, 0],
    }));
  }
  return layers;
}

export function bladeLayer(turbines: SeatedTurbine[], spinDeg: number): Layer | null {
  const drawn = turbines.filter((row) => row.hub && row.bladeScale > 0);
  if (!drawn.length) return null;
  return modelLayer(GRID3D_LAYER_IDS.turbineBlades, 'turbine-blades', drawn, {
    getPosition: (row: SeatedTurbine) => row.hub as [number, number, number],
    getScale: (row: SeatedTurbine) => [row.bladeScale, row.bladeScale, row.bladeScale],
    getColor: plantShadeRgba('Wind'),
    getOrientation: [spinDeg, 0, 0],
  });
}

function modelLayer<T extends Pickable>(
  id: string,
  model: ModelKind,
  data: T[],
  accessors: {
    getPosition: (row: T) => [number, number, number];
    getScale: (row: T) => [number, number, number];
    getColor: ((row: T) => [number, number, number, number]) | [number, number, number, number];
    getOrientation: ((row: T) => [number, number, number]) | [number, number, number];
    opacity?: number;
    /** Flat keeps steel at the authored color. PBR night light was crushing the lattice to the ground. */
    lighting?: 'flat' | 'pbr';
  },
): ScenegraphLayer<T> {
  return new ScenegraphLayer<T>({
    id,
    data,
    scenegraph: modelAsset(model),
    pickable: true,
    opacity: accessors.opacity ?? 1,
    _lighting: accessors.lighting ?? 'pbr',
    sizeScale: 1,
    onError: (error: Error) => {
      console.error(`[grid3d] model ${id}`, error);
    },
    getPosition: accessors.getPosition,
    getScale: accessors.getScale,
    getColor: accessors.getColor,
    getOrientation: accessors.getOrientation,
  });
}
