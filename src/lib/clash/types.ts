/** One detected conflict. Magnitude is meters (or square meters for overlaps). */

export type ClashType =
  | 'terrain-cut'
  | 'terrain-gap'
  | 'line-structure'
  | 'line-clearance'
  | 'line-below-terrain'
  | 'tower-in-footprint'
  | 'tower-on-water'
  | 'tower-overlap'
  | 'turbine-building'
  | 'turbine-road'
  | 'solar-building'
  | 'solar-road'
  | 'structure-overlap';

export type Severity = 'high' | 'medium' | 'low';

export type Clash = {
  type: ClashType;
  severity: Severity;
  lat: number;
  lon: number;
  assetIds: string[];
  magnitudeM: number;
  state: string;
  detail: string;
  /** Shareable /map camera link for this point. */
  link: string;
};

export type ClashThresholds = {
  terrainCutM: number;
  terrainGapM: number;
  conductorClearanceM: number;
  towerOverlapM: number;
  structureOverlapM2: number;
  assetNearRoadM: number;
  turbineBuildingM: number;
  demZoom: number;
  highM: number;
  mediumM: number;
};
