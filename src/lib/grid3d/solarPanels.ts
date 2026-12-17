/**
 * South-facing panel rows inside a USPVDB outline.
 * Rows are separated by a gap, and each panel is tilted so its north edge
 * sits higher than its south edge. The mesh is in meters, Z up.
 */

import { metersPerDegLng, type LngLat } from './geo';
import { pointInRing } from '../seating';

export type SolarPanel = {
  position: [number, number, number];
  /** East-west length, meters. The mesh itself is 1 m wide. */
  lengthM: number;
};

const PANEL_DEPTH_M = 2.3;
const ROW_GAP_M = 2.8;
const PANEL_LEN_M = 7.2;
const PANEL_GAP_M = 0.7;
const TILT_DEG = 24;
const MAX_PANELS = 2200;

export function panelMesh(): { positions: Float32Array; normals: Float32Array; indices: Uint16Array } {
  const tilt = TILT_DEG * Math.PI / 180;
  const dy = PANEL_DEPTH_M * Math.cos(tilt);
  const dz = PANEL_DEPTH_M * Math.sin(tilt);
  const y0 = -dy / 2;
  const y1 = dy / 2;
  const z0 = 0.05;
  const z1 = 0.05 + dz;
  const x0 = -0.5;
  const x1 = 0.5;
  const thick = 0.08;
  const top: number[] = [x0, y0, z0, x1, y0, z0, x1, y1, z1, x0, y1, z1];
  const bot: number[] = [x0, y0, z0 - thick, x1, y0, z0 - thick, x1, y1, z1 - thick, x0, y1, z1 - thick];
  const positions = new Float32Array([...top, ...bot]);
  const normal = [0, -Math.sin(tilt), Math.cos(tilt)];
  const down = [0, Math.sin(tilt), -Math.cos(tilt)];
  const normals = new Float32Array([
    ...normal, ...normal, ...normal, ...normal,
    ...down, ...down, ...down, ...down,
  ]);
  const indices = new Uint16Array([
    0, 1, 2, 0, 2, 3,
    4, 6, 5, 4, 7, 6,
    0, 4, 5, 0, 5, 1,
    3, 2, 6, 3, 6, 7,
    0, 3, 7, 0, 7, 4,
    1, 5, 6, 1, 6, 2,
  ]);
  return { positions, normals, indices };
}

/** Panel instances whose centers fall inside the outer ring. */
export function panelsInRing(ring: LngLat[], terrain: (lng: number, lat: number) => number | null): SolarPanel[] {
  if (ring.length < 4) return [];
  let west = Infinity;
  let east = -Infinity;
  let south = Infinity;
  let north = -Infinity;
  for (const [lng, lat] of ring) {
    west = Math.min(west, lng);
    east = Math.max(east, lng);
    south = Math.min(south, lat);
    north = Math.max(north, lat);
  }
  const midLat = (south + north) / 2;
  const mx = metersPerDegLng(midLat);
  const my = 110540;
  const spanX = (east - west) * mx;
  const spanY = (north - south) * my;
  const stepX = PANEL_LEN_M + PANEL_GAP_M;
  const stepY = PANEL_DEPTH_M + ROW_GAP_M;
  const cells = Math.max(1, (spanX / stepX) * (spanY / stepY));
  const grow = Math.max(1, Math.sqrt(cells / MAX_PANELS));
  const dx = stepX * grow;
  const dy = stepY * grow;
  const out: SolarPanel[] = [];
  for (let northM = 0; northM < (north - south) * my; northM += dy) {
    const lat = south + northM / my;
    for (let eastM = 0; eastM < (east - west) * mx; eastM += dx) {
      const lng = west + eastM / metersPerDegLng(lat);
      if (!pointInRing(lng, lat, ring)) continue;
      // Seat the low (south) edge on the ground the camera sees, so the near row does not float.
      const southLat = lat - (PANEL_DEPTH_M * 0.5) / my;
      const z = terrain(lng, southLat) ?? terrain(lng, lat);
      if (z == null) continue;
      out.push({ position: [lng, lat, z], lengthM: PANEL_LEN_M * Math.min(grow, 3.2) });
      if (out.length >= MAX_PANELS) return out;
    }
  }
  return out;
}
