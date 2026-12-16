export const GRID3D_LAYER_IDS = {
  towerLattice: 'tpl-grid3d-tower-lattice',
  towerMonopole: 'tpl-grid3d-tower-monopole',
  towerHframe: 'tpl-grid3d-tower-hframe',
  wire: 'tpl-grid3d-wire',
  wireGlow: 'tpl-grid3d-wire-glow',
  turbineTower: 'tpl-grid3d-turbine-tower',
  turbineNacelle: 'tpl-grid3d-turbine-nacelle',
  turbineBlades: 'tpl-grid3d-turbine-blades',
  turbineMarker: 'tpl-grid3d-turbine-marker',
  plantCooling: 'tpl-grid3d-plant-cooling',
  plantCoolingCell: 'tpl-grid3d-plant-cooling-cell',
  plantCoolingBank: 'tpl-grid3d-plant-cooling-bank',
  plantGas: 'tpl-grid3d-plant-gas',
  plantDam: 'tpl-grid3d-plant-dam',
  plantBattery: 'tpl-grid3d-plant-battery',
  plantHall: 'tpl-grid3d-plant-hall',
  plantStack: 'tpl-grid3d-plant-stack',
  plantStackMarked: 'tpl-grid3d-plant-stack-marked',
  plantBoiler: 'tpl-grid3d-plant-boiler',
  plantCoal: 'tpl-grid3d-plant-coal',
  plantSwitch: 'tpl-grid3d-plant-switch',
  plantTank: 'tpl-grid3d-plant-tank',
  plantTankHorizontal: 'tpl-grid3d-plant-tank-horizontal',
  solarPanels: 'tpl-grid3d-solar-panels',
  skirt: 'tpl-grid3d-skirt',
} as const;

export const GRID3D_PICK_LAYER_IDS = Object.values(GRID3D_LAYER_IDS).filter((id) => id !== GRID3D_LAYER_IDS.wireGlow);

export const SOLAR_SOURCE_ID = 'tpl-grid3d-solar';
export const SOLAR_FILL_ID = 'tpl-grid3d-solar-fill';
export const SOLAR_LINE_ID = 'tpl-grid3d-solar-line';
export const SOLAR_LABEL_SOURCE_ID = 'tpl-grid3d-solar-labels';
export const SOLAR_LABEL_ID = 'tpl-grid3d-solar-label';
export const PLANT_FOOT_SOURCE_ID = 'tpl-grid3d-plant-foot';
export const PLANT_EXTRUDE_ID = 'tpl-grid3d-plant-extrude';
export const PLANT_FOOT_LINE_ID = 'tpl-grid3d-plant-line';
export const SOLAR_PATTERN_ID = 'tpl-solar-panels';

export const GRID3D_MAP_LAYER_IDS = [SOLAR_FILL_ID, SOLAR_LINE_ID, SOLAR_LABEL_ID, PLANT_EXTRUDE_ID, PLANT_FOOT_LINE_ID];
