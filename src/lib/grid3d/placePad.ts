/**
 * Pad placement used by the renderer. Every footprint is dense-graded.
 * The floor is the highest sample plus clearance, and the skirt runs from
 * that floor down past the lowest sample. A single-point seat is only the
 * fallback when the DEM cannot grade the ring. The clash checker calls this
 * same function, so a float or a cut is the one the map actually draws.
 */

import type { LngLat } from './geo';
import { gradePad, seatOnTerrain, squareFootprint, type TerrainFn } from '../seating';
import type { SiteStructure } from './structures';

export type PadSkirt = {
  ring: [number, number, number][];
  height: number;
  color: [number, number, number, number];
};

export type PlacedPad = {
  z: number;
  gradeZ?: number;
  skirtBottom?: number;
  padRing?: LngLat[];
  skirt: PadSkirt | null;
};

function skirtFor(
  ring: LngLat[],
  padElev: number,
  skirtDepth: number,
  color: [number, number, number, number],
): PadSkirt {
  const base = padElev - skirtDepth;
  return {
    ring: ring.map(([lng, lat]) => [lng, lat, base]),
    height: skirtDepth,
    color: [color[0], color[1], color[2], 210],
  };
}

function fromGrade(
  ring: LngLat[],
  terrain: TerrainFn,
  color: [number, number, number, number],
): PlacedPad | null {
  const graded = gradePad(ring, terrain, 8, 0);
  if (!graded) return null;
  const z = graded.floorZ;
  const skirt = graded.skirtM > 0.2 ? skirtFor(ring, z, graded.skirtM, color) : null;
  return { z, gradeZ: graded.gradeZ, skirtBottom: graded.skirtBottom, padRing: ring, skirt };
}

export function placeStructurePad(
  structure: SiteStructure,
  terrain: TerrainFn,
  color: [number, number, number, number],
): PlacedPad | null {
  const wide = Math.max(structure.widthM, structure.depthM);
  const padRing = wide > 72 ? squareFootprint(structure.lng, structure.lat, 48) : structure.ring;
  const graded = fromGrade(padRing, terrain, color);
  if (graded) return graded;
  const point = seatOnTerrain(structure.lng, structure.lat, terrain);
  if (point == null) return null;
  return { z: point, skirt: null };
}

export function placeTurbinePad(
  lng: number,
  lat: number,
  terrain: TerrainFn,
  color: [number, number, number, number],
): PlacedPad | null {
  const ring = squareFootprint(lng, lat, 16);
  const graded = fromGrade(ring, terrain, color);
  if (graded) return graded;
  const point = seatOnTerrain(lng, lat, terrain);
  if (point == null) return null;
  return { z: point, skirt: null };
}
