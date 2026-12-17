import type { Layer } from '@deck.gl/core';
import { PathLayer, PolygonLayer, ScatterplotLayer } from '@deck.gl/layers';
import { ScenegraphLayer, SimpleMeshLayer } from '@deck.gl/mesh-layers';
import { GRID3D_LAYER_IDS } from './ids';
import { buildModelMesh, modelAsset, type ModelKind } from './gltf';
import { detailFade } from './lod';
import { plantRgba, plantShadeRgba, voltageRgba } from './styleAdapter';
import { getLighting } from '../terrain/lighting';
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

const plantMeshes = new Map<ModelKind, ReturnType<typeof meshFromKind>>();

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

function plantMesh(kind: ModelKind) {
  const cached = plantMeshes.get(kind);
  if (cached) return cached;
  const mesh = meshFromKind(kind);
  plantMeshes.set(kind, mesh);
  return mesh;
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

/** Screen pixels for a conductor whose width is given in meters. Clamped so a close view stays about 1–5 px. */
export function conductorPixels(widthM: number, lat: number, zoom: number): number {
  const mpp = (156543.03392 * Math.cos((lat * Math.PI) / 180)) / 2 ** zoom;
  if (!Number.isFinite(mpp) || mpp <= 0) return 1.5;
  return Math.min(5, Math.max(1.15, widthM / mpp));
}

const towerPosition = (row: SeatedTower) => row.position;
const towerScale = (row: SeatedTower) => [row.scale, row.scale, row.scale] as [number, number, number];
const towerColor = (row: SeatedTower) => row.color;
const towerOrientation = (row: SeatedTower): [number, number, number] => [0, row.heading, 0];
const wirePath = (row: SeatedWire) => row.path;
/** Meters. A pixel floor made the joint arch at the horizon. */
const wireWidth = (row: SeatedWire) => Math.min(2.2, Math.max(1.35, row.width * 0.7));
const wireColor = (row: SeatedWire) => voltageRgba(row.voltageKv, 255);

export function staticGridLayers(scene: SeatedScene, zoom = 16): Layer[] {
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
  for (const [kind, rows] of byKind) {
    const id = towerLayerId[kind];
    if (!id || !rows.length) continue;
    layers.push(modelLayer(id, kind, rows, {
      getPosition: towerPosition,
      getScale: towerScale,
      getColor: towerColor,
      getOrientation: towerOrientation,
      opacity: fade,
    }));
  }

  if (scene.wires.length) {
    const night = getLighting().preset === 'night' || getLighting().preset === 'dusk';
    layers.push(new PathLayer<SeatedWire>({
      id: GRID3D_LAYER_IDS.wire,
      data: scene.wires,
      pickable: true,
      billboard: true,
      jointRounded: true,
      capRounded: true,
      widthUnits: 'meters',
      widthMaxPixels: 3,
      opacity: fade * (night ? 0.92 : 0.88),
      getPath: wirePath,
      getColor: wireColor,
      getWidth: wireWidth,
      updateTriggers: { getColor: night ? 1 : 0, getWidth: 0 },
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
      mesh: plantMesh(model),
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
  },
): ScenegraphLayer<T> {
  return new ScenegraphLayer<T>({
    id,
    data,
    scenegraph: modelAsset(model),
    pickable: true,
    opacity: accessors.opacity ?? 1,
    // PBR so a deck LightingEffect (sun, ambient, night) shades the mesh.
    // The glTF base color stays white and getColor tints it.
    _lighting: 'pbr',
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
