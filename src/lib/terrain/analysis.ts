/** Pure topography math. Elevations are true meters, not the visual exaggeration. */

export const FEET_PER_METER = 3.280839895;
export const METERS_PER_FOOT = 0.3048;
export const CUBIC_YARDS_PER_CUBIC_METER = 1.3079506193;

export function metersToFeet(meters: number): number {
  return meters * FEET_PER_METER;
}

export function feetToMeters(feet: number): number {
  return feet * METERS_PER_FOOT;
}

/** Web-mercator width of one Terrarium pixel at `zoom`. The tiles stop at zoom 15. */
export function terrariumCellMeters(zoom: number, lat: number): number {
  const z = Math.min(15, Math.max(0, zoom));
  return (156543.03392 * Math.cos((lat * Math.PI) / 180)) / 2 ** z;
}

export function haversineMeters(a: [number, number], b: [number, number]): number {
  const R = 6371008.8;
  const φ1 = (a[1] * Math.PI) / 180;
  const φ2 = (b[1] * Math.PI) / 180;
  const dφ = ((b[1] - a[1]) * Math.PI) / 180;
  const dλ = ((b[0] - a[0]) * Math.PI) / 180;
  const s = Math.sin(dφ / 2) ** 2 + Math.cos(φ1) * Math.cos(φ2) * Math.sin(dλ / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

/** Move `eastM` / `northM` from a lng/lat. Fine for the few kilometres a pad or a profile spans. */
export function offsetMeters(lng: number, lat: number, eastM: number, northM: number): [number, number] {
  const dLat = northM / 111132;
  const dLng = eastM / (111320 * Math.max(0.2, Math.cos((lat * Math.PI) / 180)));
  return [lng + dLng, lat + dLat];
}

/**
 * Percent grade from the four neighbours of a cell.
 * `cellM` is the distance from the center sample to each neighbour.
 * A plane that rises `cellM` metres to the east is a 100% grade.
 */
export function slopePercentFromNeighbors(
  east: number,
  west: number,
  north: number,
  south: number,
  cellM: number,
): number {
  if (!(cellM > 0)) return 0;
  const dzdx = (east - west) / (2 * cellM);
  const dzdy = (north - south) / (2 * cellM);
  return Math.hypot(dzdx, dzdy) * 100;
}

/**
 * Downhill compass direction, degrees clockwise from north.
 * Null on flat ground. Higher ground to the east faces west (270).
 */
export function aspectDegrees(east: number, west: number, north: number, south: number): number | null {
  const downEast = west - east;
  const downNorth = south - north;
  if (Math.hypot(downEast, downNorth) < 1e-6) return null;
  let deg = (Math.atan2(downEast, downNorth) * 180) / Math.PI;
  if (deg < 0) deg += 360;
  return deg;
}

export type SlopeBand = '0–2%' | '2–5%' | '5–10%' | '10–15%' | 'Over 15%';

export function slopeBand(percent: number): SlopeBand {
  if (percent < 2) return '0–2%';
  if (percent < 5) return '2–5%';
  if (percent < 10) return '5–10%';
  if (percent < 15) return '10–15%';
  return 'Over 15%';
}

export type ProfileSample = { distanceM: number; elevationM: number };

export type ProfileStats = {
  minM: number;
  maxM: number;
  gainM: number;
  lossM: number;
  maxGradePct: number;
  distanceM: number;
};

export function profileStats(samples: ProfileSample[]): ProfileStats {
  if (!samples.length) {
    return { minM: 0, maxM: 0, gainM: 0, lossM: 0, maxGradePct: 0, distanceM: 0 };
  }
  let minM = Infinity;
  let maxM = -Infinity;
  let gainM = 0;
  let lossM = 0;
  let maxGradePct = 0;
  for (let i = 0; i < samples.length; i++) {
    const elevation = samples[i].elevationM;
    if (elevation < minM) minM = elevation;
    if (elevation > maxM) maxM = elevation;
    if (i === 0) continue;
    const prev = samples[i - 1];
    const delta = elevation - prev.elevationM;
    const run = samples[i].distanceM - prev.distanceM;
    if (delta > 0) gainM += delta;
    else lossM += -delta;
    if (run > 0) maxGradePct = Math.max(maxGradePct, (Math.abs(delta) / run) * 100);
  }
  return { minM, maxM, gainM, lossM, maxGradePct, distanceM: samples[samples.length - 1].distanceM };
}

/** Walk a polyline and keep a point about every `stepM` metres, plus the end. */
export function resampleLine(coords: [number, number][], stepM: number): [number, number][] {
  if (!coords.length || !(stepM > 0)) return coords.slice();
  const out: [number, number][] = [coords[0]];
  let carry = 0;
  for (let i = 1; i < coords.length; i++) {
    const seg = haversineMeters(coords[i - 1], coords[i]);
    if (seg === 0) continue;
    let dist = stepM - carry;
    while (dist <= seg + 1e-6) {
      const t = Math.min(1, dist / seg);
      out.push([
        coords[i - 1][0] + (coords[i][0] - coords[i - 1][0]) * t,
        coords[i - 1][1] + (coords[i][1] - coords[i - 1][1]) * t,
      ]);
      dist += stepM;
    }
    carry = seg - (dist - stepM);
    if (carry < 0) carry = 0;
  }
  const last = coords[coords.length - 1];
  const prev = out[out.length - 1];
  if (haversineMeters(prev, last) > 1) out.push(last);
  return out;
}

export function profileFromElevations(coords: [number, number][], elevations: number[]): ProfileSample[] {
  const samples: ProfileSample[] = [];
  let distance = 0;
  for (let i = 0; i < coords.length; i++) {
    if (i > 0) distance += haversineMeters(coords[i - 1], coords[i]);
    if (!Number.isFinite(elevations[i])) continue;
    samples.push({ distanceM: distance, elevationM: elevations[i] });
  }
  return samples;
}

export function pointInRing(lng: number, lat: number, ring: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const crosses = (yi > lat) !== (yj > lat);
    if (crosses && lng < ((xj - xi) * (lat - yi)) / ((yj - yi) || 1e-12) + xi) inside = !inside;
  }
  return inside;
}

export type AreaCell = { elevationM: number; slopePct: number };

export type AreaStats = {
  minM: number;
  maxM: number;
  meanM: number;
  reliefM: number;
  meanSlopePct: number;
  maxSlopePct: number;
  /** Share of sampled cells whose slope is under 5%. The buildable-pad figure. */
  pctUnder5: number;
  /** Volume above the mean, cubic metres. A rule-of-thumb cut to a flat pad. */
  cutM3: number;
  /** Volume below the mean, cubic metres. A rule-of-thumb fill to the same pad. */
  fillM3: number;
  cellCount: number;
  cellAreaM2: number;
};

/**
 * Pad estimate at the mean elevation of the samples.
 * Cut and fill ignore bulking, roads, and anything outside the sampled cells.
 */
export function areaStats(cells: AreaCell[], cellAreaM2: number): AreaStats {
  const empty: AreaStats = {
    minM: 0, maxM: 0, meanM: 0, reliefM: 0, meanSlopePct: 0, maxSlopePct: 0,
    pctUnder5: 0, cutM3: 0, fillM3: 0, cellCount: 0, cellAreaM2,
  };
  if (!cells.length || !(cellAreaM2 > 0)) return empty;
  let minM = Infinity;
  let maxM = -Infinity;
  let sum = 0;
  let slopeSum = 0;
  let maxSlopePct = 0;
  let under = 0;
  for (const cell of cells) {
    if (cell.elevationM < minM) minM = cell.elevationM;
    if (cell.elevationM > maxM) maxM = cell.elevationM;
    sum += cell.elevationM;
    slopeSum += cell.slopePct;
    if (cell.slopePct > maxSlopePct) maxSlopePct = cell.slopePct;
    if (cell.slopePct < 5) under += 1;
  }
  const meanM = sum / cells.length;
  let cutM3 = 0;
  let fillM3 = 0;
  for (const cell of cells) {
    const delta = cell.elevationM - meanM;
    if (delta > 0) cutM3 += delta * cellAreaM2;
    else fillM3 += -delta * cellAreaM2;
  }
  return {
    minM, maxM, meanM, reliefM: maxM - minM,
    meanSlopePct: slopeSum / cells.length,
    maxSlopePct,
    pctUnder5: (under / cells.length) * 100,
    cutM3, fillM3,
    cellCount: cells.length,
    cellAreaM2,
  };
}

/** MapLibre rejects terrain exaggeration below 0 and drops the basemap. */
export function clampTerrainExaggeration(value: number): number {
  if (!Number.isFinite(value) || value < 0) return 0;
  return value;
}

/** Manual relief slider. True scale is 1×. The slider cannot leave 1×–3×. */
export const RELIEF_MIN = 1;
export const RELIEF_MAX = 3;

export function clampReliefSlider(value: number): number {
  if (!Number.isFinite(value)) return RELIEF_MIN;
  return Math.min(RELIEF_MAX, Math.max(RELIEF_MIN, value));
}

/**
 * Vertical scale for the terrain mesh.
 * This is the slider, at every zoom. There is no automatic close-in ramp:
 * a regional view stays at the same true scale as a close one.
 * Flat ground stays flat: this only multiplies the elevation the tiles already have.
 */
export function exaggerationForZoom(_zoom: number, closeIn = RELIEF_MIN): number {
  return clampTerrainExaggeration(clampReliefSlider(closeIn));
}
