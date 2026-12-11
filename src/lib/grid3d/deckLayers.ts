import type { Layer } from '@deck.gl/core';
import { PathLayer, PolygonLayer, ScatterplotLayer } from '@deck.gl/layers';
import { ScenegraphLayer } from '@deck.gl/mesh-layers';
import { GRID3D_LAYER_IDS } from './ids';
import { modelAsset, type ModelKind } from './gltf';
import { plantRgba, plantShadeRgba } from './styleAdapter';
import { STANDARD_MATERIAL } from '../seating';
import type { GridRecord } from './records';
import type { SeatedPlant, SeatedScene, SeatedTower, SeatedTurbine, SeatedWire } from './scene';

type Pickable = { record: GridRecord };

const PLANT_LAYER: Record<SeatedPlant['model'], string> = {
  'cooling-tower': GRID3D_LAYER_IDS.plantCooling,
  'gas-hall': GRID3D_LAYER_IDS.plantGas,
  dam: GRID3D_LAYER_IDS.plantDam,
  battery: GRID3D_LAYER_IDS.plantBattery,
  hall: GRID3D_LAYER_IDS.plantHall,
};

export function staticGridLayers(scene: SeatedScene): Layer[] {
  const layers: Layer[] = [];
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
      getPosition: (row: SeatedTower) => row.position,
      getScale: (row: SeatedTower) => [row.scale, row.scale, row.scale] as [number, number, number],
      getColor: (row: SeatedTower) => row.color,
      getOrientation: [0, 0, 0],
    }));
  }

  if (scene.wires.length) {
    layers.push(new PathLayer<SeatedWire>({
      id: GRID3D_LAYER_IDS.wire,
      data: scene.wires,
      pickable: true,
      billboard: true,
      jointRounded: true,
      capRounded: true,
      widthUnits: 'pixels',
      widthMinPixels: 1,
      getPath: (row) => row.path,
      getColor: (row) => row.color,
      getWidth: (row) => row.width,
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
    layers.push(modelLayer(PLANT_LAYER[model], model, rows, {
      getPosition: (row: SeatedPlant) => row.position,
      getScale: (row: SeatedPlant) => [row.scale, row.scale, row.scale],
      getColor: (row: SeatedPlant) => row.color,
      getOrientation: [0, 0, 0],
    }));
  }
  const skirts = scene.plants.filter((row) => row.padRing && row.floorZ != null && row.skirtBottom != null);
  if (skirts.length) {
    layers.push(new PolygonLayer<SeatedPlant>({
      id: 'tpl-grid3d-plant-skirt',
      data: skirts,
      pickable: false,
      extruded: true,
      filled: true,
      stroked: false,
      wireframe: false,
      material: STANDARD_MATERIAL,
      getPolygon: (row) => (row.padRing || []).map(([lng, lat]) => [lng, lat, row.skirtBottom as number]),
      getElevation: (row) => Math.max(0.3, (row.floorZ as number) - (row.skirtBottom as number)),
      getFillColor: (row) => [row.color[0], row.color[1], row.color[2], 230],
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
  },
): ScenegraphLayer<T> {
  return new ScenegraphLayer<T>({
    id,
    data,
    scenegraph: modelAsset(model),
    pickable: true,
    _lighting: 'flat',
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
