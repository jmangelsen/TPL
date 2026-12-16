/**
 * Shared terrain seating for campus halls, grid plants, and wind turbines.
 *
 * gradePad samples a footprint on a dense grid, picks a cut/fill median, and
 * returns a floor that clears the highest sample plus a skirt that reaches
 * below the lowest one. seatFootprint is that same pad as { padElev, skirtDepth }
 * for the grid PMTiles path. seatOnTerrain is the single-point form. None of
 * them set a light: callers keep a plain Phong material so a LightingEffect
 * can drive sun and night.
 */

export type LngLat = [number, number];
export type TerrainFn = (lng: number, lat: number) => number | null;
/** Sampler used by the grid plant and turbine path. */
export type DemSampler = TerrainFn;

/** padElev is the rendered floor. skirtDepth is how far that floor stands above the skirt base. */
export type SeatResult = {
  padElev: number;
  skirtDepth: number;
};

export type TerrainSample = { lng: number; lat: number; z: number };

/** Floor sits this far above the highest sample so the mesh does not z-fight the roof. */
export const PAD_CLEARANCE_M = 0.2;
/** Skirt continues this far past the lowest sample so the edge is not floating. */
export const SKIRT_MARGIN_M = 0.4;

export type GradedPad = {
  /** Cut/fill level (median of the samples), in the same vertical units as the samples. */
  gradeZ: number;
  /** Rendered floor. At least the highest sample plus clearance. */
  floorZ: number;
  minZ: number;
  maxZ: number;
  skirtBottom: number;
  /** Floor minus skirt bottom. */
  skirtM: number;
  samples: TerrainSample[];
  missed: number;
};

export type PadFit = {
  /** Positive when terrain rises through the roof. */
  terrainAboveRoofM: number;
  /** Positive when the skirt stops short of the ground. */
  gapM: number;
  /** Highest sample minus lowest sample under the footprint. */
  reliefM: number;
};

/**
 * Phong response only. No light direction or color, so the map's LightingEffect
 * stays in charge. Ambient is high enough that a night preset still shows the
 * roof and wall tones; diffuse lets the sun separate roofs from walls.
 */
export const STANDARD_MATERIAL = {
  ambient: 0.64,
  diffuse: 0.52,
  shininess: 28,
  specularColor: [210, 216, 224] as [number, number, number],
};

export function seatOnTerrain(lng: number, lat: number, terrain: TerrainFn, offsetM = 0): number | null {
  const z = terrain(lng, lat);
  if (z == null || !Number.isFinite(z)) return null;
  return z + offsetM;
}

export function pointInRing(lng: number, lat: number, ring: LngLat[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    if ((yi > lat) !== (yj > lat) && lng < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-15) + xi) inside = !inside;
  }
  return inside;
}

export function ringCentroid(ring: LngLat[]): LngLat {
  const pts = openRing(ring);
  let x = 0;
  let y = 0;
  for (const p of pts) {
    x += p[0];
    y += p[1];
  }
  return [x / pts.length, y / pts.length];
}

function metersPerDeg(lat: number): { lng: number; lat: number } {
  return { lat: 111320, lng: 111320 * Math.cos((lat * Math.PI) / 180) };
}

function toLocal(lng: number, lat: number, origin: LngLat): [number, number] {
  const m = metersPerDeg(origin[1]);
  return [(lng - origin[0]) * m.lng, (lat - origin[1]) * m.lat];
}

function toLngLat(x: number, y: number, origin: LngLat): LngLat {
  const m = metersPerDeg(origin[1]);
  return [origin[0] + x / m.lng, origin[1] + y / m.lat];
}

function openRing(ring: LngLat[]): LngLat[] {
  if (ring.length > 1 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1]) {
    return ring.slice(0, -1);
  }
  return ring;
}

/** Push each vertex outward from the centroid so a pad covers the wall, not only the floor line. */
export function bufferRing(ring: LngLat[], meters: number): LngLat[] {
  const pts = openRing(ring);
  if (pts.length < 3 || meters === 0) return ring;
  const origin = ringCentroid(pts);
  const local = pts.map(([lng, lat]) => toLocal(lng, lat, origin));
  const grown = local.map(([x, y]) => {
    const len = Math.hypot(x, y) || 1;
    const s = (len + meters) / len;
    return toLngLat(x * s, y * s, origin);
  });
  grown.push(grown[0]);
  return grown;
}

export function squareRing(lng: number, lat: number, halfM: number): LngLat[] {
  const origin: LngLat = [lng, lat];
  const corners: [number, number][] = [
    [-halfM, -halfM],
    [halfM, -halfM],
    [halfM, halfM],
    [-halfM, halfM],
  ];
  const ring = corners.map(([x, y]) => toLngLat(x, y, origin));
  ring.push(ring[0]);
  return ring;
}

/**
 * Points inside the ring. Vertices and the centroid are always included.
 * `phaseM` shifts the grid so a second pass can land between the grading samples.
 */
export function ringSamples(ring: LngLat[], spacingM: number, phaseM = 0): LngLat[] {
  const pts = openRing(ring);
  if (pts.length < 3) return [];
  const origin = ringCentroid(pts);
  const local = pts.map(([lng, lat]) => toLocal(lng, lat, origin));
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [x, y] of local) {
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  const span = Math.max(maxX - minX, maxY - minY, spacingM);
  const step = Math.max(spacingM, span / 28);
  const out: LngLat[] = phaseM === 0 ? [...pts, origin] : [origin];
  const x0 = minX + (phaseM % step);
  const y0 = minY + (phaseM % step);
  for (let x = x0; x <= maxX; x += step) {
    for (let y = y0; y <= maxY; y += step) {
      const ll = toLngLat(x, y, origin);
      if (pointInRing(ll[0], ll[1], ring)) out.push(ll);
      if (out.length > 700) return out;
    }
  }
  return out;
}

/** One bad DEM pixel must not extrude a pad into a slab. Real hillside relief stays. */
function withoutElevationSpikes(samples: TerrainSample[]): TerrainSample[] {
  if (samples.length < 6) return samples;
  const zs = samples.map((sample) => sample.z).sort((a, b) => a - b);
  const mid = zs[Math.floor(zs.length / 2)];
  const kept = samples.filter((sample) => Math.abs(sample.z - mid) <= 80);
  if (kept.length < samples.length * 0.55) return samples;
  return kept;
}

export function gradeSamples(samples: TerrainSample[]): GradedPad | null {
  if (!samples.length) return null;
  const zs = samples.map((s) => s.z).sort((a, b) => a - b);
  const minZ = zs[0];
  const maxZ = zs[zs.length - 1];
  const mid = Math.floor(zs.length / 2);
  const gradeZ = zs.length % 2 === 1 ? zs[mid] : (zs[mid - 1] + zs[mid]) / 2;
  const floorZ = maxZ + PAD_CLEARANCE_M;
  const skirtBottom = minZ - SKIRT_MARGIN_M;
  return {
    gradeZ,
    floorZ,
    minZ,
    maxZ,
    skirtBottom,
    skirtM: floorZ - skirtBottom,
    samples,
    missed: 0,
  };
}

export function gradePad(ring: LngLat[], terrain: TerrainFn, spacingM = 10, minCoverage = 0.55): GradedPad | null {
  const pts = ringSamples(ring, spacingM, 0);
  if (!pts.length) return null;
  const samples: TerrainSample[] = [];
  let missed = 0;
  for (const [lng, lat] of pts) {
    const z = terrain(lng, lat);
    if (z == null || !Number.isFinite(z)) {
      missed += 1;
      continue;
    }
    samples.push({ lng, lat, z });
  }
  if (!samples.length || samples.length / pts.length < minCoverage) return null;
  const graded = gradeSamples(withoutElevationSpikes(samples));
  if (!graded) return null;
  graded.missed = missed;
  return graded;
}

/**
 * Grade a footprint for a plant or turbine. padElev is the floor (highest
 * sample plus clearance). skirtDepth reaches the lowest sample minus the
 * skirt margin. A point the sampler cannot answer is skipped. Null only when
 * every sample is missing or the ring is too small to grade.
 */
export function seatFootprint(footprint: LngLat[], demSampler: DemSampler): SeatResult | null {
  if (footprint.length < 3) return null;
  const graded = gradePad(footprint, demSampler, 10, 0);
  if (!graded) return null;
  return { padElev: graded.floorZ, skirtDepth: graded.skirtM };
}

/** Closed square ring. `sideM` is the full side length, matching the grid callers. */
export function squareFootprint(lng: number, lat: number, sideM: number): LngLat[] {
  return squareRing(lng, lat, sideM / 2);
}

/** Independent of the samples that chose the pad, so a peak between them still counts. */
export function measurePad(
  ring: LngLat[],
  terrain: TerrainFn,
  floorZ: number,
  roofZ: number,
  skirtBottom: number,
  spacingM = 9,
): PadFit | null {
  const pts = ringSamples(ring, spacingM, spacingM / 2);
  const zs: number[] = [];
  for (const [lng, lat] of pts) {
    const z = terrain(lng, lat);
    if (z == null || !Number.isFinite(z)) continue;
    zs.push(z);
  }
  if (!zs.length) return null;
  let above = -Infinity;
  let gap = 0;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const z of zs) {
    above = Math.max(above, z - roofZ);
    if (z < skirtBottom) gap = Math.max(gap, skirtBottom - z);
    minZ = Math.min(minZ, z);
    maxZ = Math.max(maxZ, z);
  }
  return { terrainAboveRoofM: above, gapM: gap, reliefM: maxZ - minZ };
}

export function terrariumEncode(meters: number): [number, number, number] {
  let scaled = Math.round((meters + 32768) * 256);
  scaled = Math.max(0, Math.min(scaled, 256 * 256 * 256 - 1));
  const b = scaled % 256;
  const rest = Math.floor(scaled / 256);
  const g = rest % 256;
  const r = Math.floor(rest / 256);
  return [r, g, b];
}

export function terrariumDecode(r: number, g: number, b: number): number {
  return r * 256 + g + b / 256 - 32768;
}

/**
 * Elevation under a lattice footprint.
 * The feet use the lowest sample, so a tower whose base reaches over a
 * lake edge sits on that water instead of hanging at the bank height.
 */
export function towerFootElevation(lng: number, lat: number, terrain: TerrainFn, halfM = 8): number | null {
  const reach = Math.max(4, halfM);
  const dLat = reach / 111132;
  const dLng = reach / (111320 * Math.max(0.2, Math.cos((lat * Math.PI) / 180)));
  const samples = [
    terrain(lng, lat),
    terrain(lng + dLng, lat),
    terrain(lng - dLng, lat),
    terrain(lng, lat + dLat),
    terrain(lng, lat - dLat),
    terrain(lng + dLng, lat + dLat),
    terrain(lng - dLng, lat - dLat),
  ];
  const zs = samples.filter((z): z is number => z != null && Number.isFinite(z));
  if (!zs.length) return null;
  return Math.min(...zs);
}
