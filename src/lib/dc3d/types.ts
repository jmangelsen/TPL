/**
 * Free-tier 3D data-center campuses.
 * Isolated from terrain/ and grid3d/. The map only calls useDc3dCampuses.
 */

export const DC3D_MODEL_ZOOM = 13;
/** Single-story data hall when OSM has no height. Midpoint of the 12–15 m range. */
export const ESTIMATED_HALL_HEIGHT_M = 13.5;

export type MwQuality = 'estimated' | 'reported' | 'filed';
export type TieStatus = 'confirmed' | 'inferred' | 'unmapped';
export type HeightQuality = 'measured' | 'estimated';
export type DetailQuality = 'illustrative' | 'osm';

export interface DcCampus {
  id: string;
  name: string;
  operator: string;
  /** Extra context that is not the operating MW (owner notes, phase sums). */
  operatorNote: string;
  location: string;
  state: string;
  country: 'US';
  lat: number;
  lon: number;
  /** Operating IT megawatts used for the ranking. */
  mw: number;
  mwQuality: MwQuality;
  mwBasis: string;
  mwSourceName: string;
  mwSourceUrl: string;
  /** ISO date (YYYY-MM-DD) of the MW source. */
  mwSourceDate: string;
  mwNote: string;
  status: 'operating';
  primarySourceName: string;
  primarySourceUrl: string;
  buildingCount: number;
  measuredHeightCount: number;
  substationName: string | null;
  /** Substation voltage when OSM tags one. Null when unpublished. */
  voltageKV: number | null;
  /** polygon: OSM way. point: OSM node, yard drawn around it is illustrative. none: not in OSM. */
  substationFootprint: 'polygon' | 'point' | 'none';
  tieStatus: TieStatus;
  tieVoltageKV: number | null;
  tieSourceName: string;
  tieSourceUrl: string;
  tieSourceDate: string;
  tieNote: string;
}

export interface DcBuilding {
  osm: string;
  ring: [number, number][];
  heightM: number;
  heightQuality: HeightQuality;
  source: 'osm' | 'microsoft';
  areaM2: number;
  name?: string;
}

export interface DcSubstation {
  osm: string;
  name: string;
  voltageKV: number | null;
  ring: [number, number][] | null;
  lng: number;
  lat: number;
  quality: 'verified';
  sourceUrl: string;
}

export interface DcTie {
  status: TieStatus;
  path: [number, number][];
  voltageKV: number | null;
  sourceName?: string;
  sourceUrl?: string;
  sourceDate?: string;
  note?: string;
  distanceM?: number;
}

export interface DcGeometryCampus {
  id: string;
  buildings: DcBuilding[];
  substation: DcSubstation | null;
  tie: DcTie;
  generators: { lng: number; lat: number; osm?: string }[];
  coolingTowers: { lng: number; lat: number; osm?: string }[];
  outline: { ring: [number, number][]; name?: string; osm?: string } | null;
}

export interface MeshInstance {
  position: [number, number, number];
  scale: [number, number, number];
  orientation: [number, number, number];
  kind: 'cooling' | 'generator' | 'transformer' | 'tower';
  quality: DetailQuality;
  campusId: string;
  /** Roof or ground offset in meters, added on top of terrain when seating. */
  zOffset: number;
}
