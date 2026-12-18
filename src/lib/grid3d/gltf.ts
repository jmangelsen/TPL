/**
 * Low-poly glTF models for towers, turbines, and plant type symbols.
 *
 * Meshes are Z-up. deck.gl's scenegraph shader treats model Z as up in the
 * meter offset, and the loader used here does not apply a Y-up conversion.
 * Uniform scale keeps the proportions when a tower is sized to its height.
 */

export type ModelKind =
  | 'lattice'
  | 'monopole'
  | 'h-frame'
  | 'turbine-tower'
  | 'turbine-nacelle'
  | 'turbine-blades'
  | 'cooling-tower'
  | 'cooling-cell'
  | 'cooling-bank'
  | 'gas-hall'
  | 'dam'
  | 'battery'
  | 'hall'
  | 'stack'
  | 'stack-marked'
  | 'boiler'
  | 'coal'
  | 'switch'
  | 'tank'
  | 'tank-horizontal';

/** Native height (Z, meters) of each model before uniform scale. */
export const MODEL_NATIVE_HEIGHT: Record<ModelKind, number> = {
  lattice: 40,
  monopole: 32,
  'h-frame': 28,
  'turbine-tower': 80,
  'turbine-nacelle': 3,
  'turbine-blades': 40,
  'cooling-tower': 120,
  'cooling-cell': 13.1,
  'cooling-bank': 13.5,
  'gas-hall': 28,
  dam: 22,
  battery: 4,
  hall: 16,
  stack: 160,
  'stack-marked': 160,
  boiler: 40,
  coal: 8,
  switch: 16,
  tank: 16,
  'tank-horizontal': 12,
};

/** Plan size of a plant model before non-uniform scale, in meters. */
export const MODEL_FOOTPRINT: Partial<Record<ModelKind, { w: number; d: number }>> = {
  'cooling-tower': { w: 68, d: 68 },
  'cooling-cell': { w: 96, d: 18 },
  'cooling-bank': { w: 72, d: 72 },
  'gas-hall': { w: 44, d: 28 },
  dam: { w: 80, d: 22 },
  battery: { w: 46, d: 18 },
  hall: { w: 36, d: 24 },
  stack: { w: 12, d: 12 },
  'stack-marked': { w: 12, d: 12 },
  boiler: { w: 70, d: 34 },
  coal: { w: 56, d: 36 },
  switch: { w: 64, d: 40 },
  tank: { w: 16, d: 16 },
  'tank-horizontal': { w: 40, d: 12 },
};

/** Rotor radius of the blade model, meters. Scale by (diameter / 2) / this. */
export const BLADE_NATIVE_RADIUS = 40;

type Vec3 = [number, number, number];
type RGB = [number, number, number];

const WHITE: RGB = [1, 1, 1];
/** Light gray-beige metal siding. Kept light so a low winter sun still reads as day. */
const WALL: RGB = [0.9, 0.86, 0.78];
/** Darker than the siding, still light enough that an unlit roof is charcoal rather than a hole. */
const ROOF: RGB = [0.6, 0.61, 0.64];
/** Corner posts and the eave, a step darker than the siding. */
const EDGE: RGB = [0.68, 0.64, 0.58];
const CONCRETE: RGB = [0.84, 0.83, 0.78];
const CONCRETE_DARK: RGB = [0.42, 0.42, 0.44];
const FLUE: RGB = [0.16, 0.16, 0.17];
const CELL: RGB = [0.78, 0.8, 0.82];
const CELL_ROOF: RGB = [0.58, 0.6, 0.63];
const CELL_EDGE: RGB = [0.48, 0.5, 0.53];
const FAN: RGB = [0.15, 0.16, 0.18];
const FAN_RIM: RGB = [0.58, 0.61, 0.63];
const TANK_WALL: RGB = [0.75, 0.76, 0.78];
const TANK_ROOF: RGB = [0.46, 0.48, 0.51];
const STEEL: RGB = [0.64, 0.66, 0.68];
const FAA_RED: RGB = [0.66, 0.11, 0.08];
const FAA_WHITE: RGB = [0.91, 0.91, 0.88];

class Mesh {
  positions: number[] = [];
  normals: number[] = [];
  colors: number[] = [];
  indices: number[] = [];

  /**
   * Closed box. Winding matches the outward normal: the previous order
   * pointed the normals inward, and the sun then left every wall black.
   * The top face takes the roof color; the walls take the siding color.
   */
  addAabb(min: Vec3, max: Vec3, wall: RGB = WHITE, roof: RGB = wall): void {
    const [x0, y0, z0] = min;
    const [x1, y1, z1] = max;
    const corners: Vec3[] = [
      [x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0],
      [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1],
    ];
    const faces: [number, number, number, number, Vec3, RGB][] = [
      [0, 3, 2, 1, [0, 0, -1], wall],
      [4, 5, 6, 7, [0, 0, 1], roof],
      [0, 1, 5, 4, [0, -1, 0], wall],
      [3, 7, 6, 2, [0, 1, 0], wall],
      [0, 4, 7, 3, [-1, 0, 0], wall],
      [1, 2, 6, 5, [1, 0, 0], wall],
    ];
    for (const [a, b, c, d, normal, color] of faces) {
      this.tri(corners[a], corners[b], corners[c], normal, color);
      this.tri(corners[a], corners[c], corners[d], normal, color);
    }
  }

  addBox(cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, wall: RGB = WHITE, roof: RGB = wall): void {
    this.addAabb(
      [cx - sx / 2, cy - sy / 2, cz - sz / 2],
      [cx + sx / 2, cy + sy / 2, cz + sz / 2],
      wall,
      roof,
    );
  }

  /** Beam with a square cross-section from A to B. */
  addBeam(a: Vec3, b: Vec3, half: number): void {
    const dir: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const len = Math.hypot(dir[0], dir[1], dir[2]);
    if (len < 1e-4) return;
    const axis: Vec3 = [dir[0] / len, dir[1] / len, dir[2] / len];
    const helper: Vec3 = Math.abs(axis[2]) > 0.85 ? [1, 0, 0] : [0, 0, 1];
    const side = normalize(cross(helper, axis));
    const up = cross(axis, side);
    const corner = (p: Vec3, sx: number, sy: number): Vec3 => [
      p[0] + (side[0] * sx + up[0] * sy) * half,
      p[1] + (side[1] * sx + up[1] * sy) * half,
      p[2] + (side[2] * sx + up[2] * sy) * half,
    ];
    const signs: [number, number][] = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    const start = signs.map(([sx, sy]) => corner(a, sx, sy));
    const end = signs.map(([sx, sy]) => corner(b, sx, sy));
    const base = this.positions.length / 3;
    for (let i = 0; i < 4; i++) {
      const n = normalize(sub(start[i], a));
      this.push(start[i], n, STEEL);
    }
    for (let i = 0; i < 4; i++) {
      const n = normalize(sub(end[i], b));
      this.push(end[i], n, STEEL);
    }
    const quad = (a0: number, b0: number, c0: number, d0: number) => {
      this.indices.push(base + a0, base + b0, base + c0, base + a0, base + c0, base + d0);
    };
    quad(0, 1, 2, 3);
    quad(4, 7, 6, 5);
    quad(0, 4, 5, 1);
    quad(1, 5, 6, 2);
    quad(2, 6, 7, 3);
    quad(3, 7, 4, 0);
  }

  /** Vertical frustum. Z-up, centered on x/y. Caps default on; a shell passes false. */
  addFrustum(cx: number, cy: number, z0: number, z1: number, r0: number, r1: number, sides = 8, color: RGB = WHITE, caps = true): void {
    const base = this.positions.length / 3;
    const ring = (z: number, r: number) => {
      for (let i = 0; i < sides; i++) {
        const a = (i / sides) * Math.PI * 2;
        const x = Math.cos(a);
        const y = Math.sin(a);
        const lean = r0 - r1;
        this.push([cx + x * r, cy + y * r, z], normalize([x, y, lean * 0.15]), color);
      }
    };
    ring(z0, r0);
    ring(z1, r1);
    for (let i = 0; i < sides; i++) {
      const n = (i + 1) % sides;
      this.indices.push(base + i, base + n, base + sides + n, base + i, base + sides + n, base + sides + i);
    }
    if (!caps) return;
    const cap = (z: number, r: number, up: boolean) => {
      const center = this.positions.length / 3;
      this.push([cx, cy, z], [0, 0, up ? 1 : -1], color);
      const start = this.positions.length / 3;
      for (let i = 0; i < sides; i++) {
        const a = (i / sides) * Math.PI * 2;
        this.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r, z], [0, 0, up ? 1 : -1], color);
      }
      for (let i = 0; i < sides; i++) {
        const n = (i + 1) % sides;
        this.indices.push(center, start + (up ? i : n), start + (up ? n : i));
      }
    };
    cap(z0, r0, false);
    cap(z1, r1, true);
  }

  /** Cylinder along X, sitting on Z = 0. Radius is the vertical size. */
  addTubeX(x0: number, x1: number, radius: number, sides: number, color: RGB): void {
    const base = this.positions.length / 3;
    const ring = (x: number) => {
      for (let i = 0; i < sides; i++) {
        const a = (i / sides) * Math.PI * 2;
        const y = Math.cos(a);
        const z = Math.sin(a);
        this.push([x, y * radius, z * radius + radius], [0, y, z], color);
      }
    };
    ring(x0);
    ring(x1);
    for (let i = 0; i < sides; i++) {
      const n = (i + 1) % sides;
      this.indices.push(base + i, base + n, base + sides + i, base + n, base + sides + n, base + sides + i);
    }
    const cap = (x: number, sign: number) => {
      const center = this.positions.length / 3;
      this.push([x, 0, radius], [sign, 0, 0], color);
      const start = this.positions.length / 3;
      for (let i = 0; i < sides; i++) {
        const a = (i / sides) * Math.PI * 2;
        this.push([x, Math.cos(a) * radius, Math.sin(a) * radius + radius], [sign, 0, 0], color);
      }
      for (let i = 0; i < sides; i++) {
        const n = (i + 1) % sides;
        this.indices.push(center, start + (sign > 0 ? i : n), start + (sign > 0 ? n : i));
      }
    };
    cap(x0, -1);
    cap(x1, 1);
  }

  private tri(a: Vec3, b: Vec3, c: Vec3, normal: Vec3, color: RGB = WHITE): void {
    this.push(a, normal, color);
    this.push(b, normal, color);
    this.push(c, normal, color);
    const i = this.positions.length / 3;
    this.indices.push(i - 3, i - 2, i - 1);
  }

  push(p: Vec3, n: Vec3, color: RGB = WHITE): void {
    this.positions.push(p[0], p[1], p[2]);
    this.normals.push(n[0], n[1], n[2]);
    this.colors.push(color[0], color[1], color[2]);
  }
}

function sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function normalize(v: Vec3): Vec3 {
  const len = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / len, v[1] / len, v[2] / len];
}

function rotY(p: Vec3, deg: number): Vec3 {
  const a = (deg * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [p[0] * c + p[2] * s, p[1], -p[0] * s + p[2] * c];
}

function lattice(mesh: Mesh): void {
  const h = MODEL_NATIVE_HEIGHT.lattice;
  const legs: [Vec3, Vec3][] = [
    [[-4.2, -4.2, 0], [-1.2, -1.2, h]],
    [[4.2, -4.2, 0], [1.2, -1.2, h]],
    [[4.2, 4.2, 0], [1.2, 1.2, h]],
    [[-4.2, 4.2, 0], [-1.2, 1.2, h]],
  ];
  for (const [a, b] of legs) mesh.addBeam(a, b, 0.72);
  const levels = [0, 8, 16, 24, 32];
  const rings: Vec3[][] = [];
  for (const z of levels) {
    const t = z / h;
    const w = 4.2 + (1.2 - 4.2) * t;
    const ring: Vec3[] = [[-w, -w, z], [w, -w, z], [w, w, z], [-w, w, z]];
    rings.push(ring);
    for (let i = 0; i < 4; i++) mesh.addBeam(ring[i], ring[(i + 1) % 4], 0.38);
  }
  for (let level = 0; level < rings.length - 1; level++) {
    const lower = rings[level];
    const upper = rings[level + 1];
    for (let i = 0; i < 4; i++) {
      mesh.addBeam(lower[i], upper[(i + 1) % 4], 0.32);
      mesh.addBeam(lower[(i + 1) % 4], upper[i], 0.32);
    }
  }
  // Crossarm stays at the attachment fraction so the conductor meets the insulators.
  const armZ = h * 0.84;
  mesh.addBox(0, 0, armZ, 22, 0.9, 1.15);
  for (const x of [-9.2, -4.6, 4.6, 9.2]) mesh.addBox(x, 0, armZ - 1.35, 0.28, 0.28, 1.8);
}

function monopole(mesh: Mesh): void {
  const h = MODEL_NATIVE_HEIGHT.monopole;
  mesh.addFrustum(0, 0, 0, h, 0.85, 0.32, 8);
  for (const z of [h * 0.9, h * 0.78, h * 0.66]) mesh.addBox(0, 0, z, 8.2, 0.42, 0.5);
}

function hframe(mesh: Mesh): void {
  const h = MODEL_NATIVE_HEIGHT['h-frame'];
  mesh.addFrustum(-5.4, 0, 0, h, 0.85, 0.42, 6);
  mesh.addFrustum(5.4, 0, 0, h, 0.85, 0.42, 6);
  const armZ = h * 0.93;
  mesh.addBox(0, 0, armZ, 18, 0.85, 1.05);
  for (const x of [-7.2, 0, 7.2]) mesh.addBox(x, 0, armZ - 1.2, 0.24, 0.24, 1.7);
  mesh.addBeam([-5.4, 0, h * 0.42], [5.4, 0, h * 0.62], 0.28);
  mesh.addBeam([5.4, 0, h * 0.42], [-5.4, 0, h * 0.62], 0.28);
  mesh.addBeam([-5.4, 0, h * 0.16], [5.4, 0, h * 0.34], 0.24);
  mesh.addBeam([5.4, 0, h * 0.16], [-5.4, 0, h * 0.34], 0.24);
  mesh.addBeam([-5.4, 0, h * 0.62], [0, 0, armZ], 0.24);
  mesh.addBeam([5.4, 0, h * 0.62], [0, 0, armZ], 0.24);
  mesh.addBox(0, 0, h * 0.55, 12.4, 0.38, 0.38);
}

function turbineTower(mesh: Mesh): void {
  mesh.addFrustum(0, 0, 0, MODEL_NATIVE_HEIGHT['turbine-tower'], 2.1, 1.15, 10);
}

function turbineNacelle(mesh: Mesh): void {
  mesh.addAabb([-1.5, 0.4, -1.3], [1.5, 7.2, 1.5]);
  mesh.addBox(0, 0.2, 0, 1.6, 1.2, 1.6);
}

function turbineBlades(mesh: Mesh): void {
  for (const deg of [0, 120, 240]) {
    const corners: Vec3[] = [
      [-0.35, -0.12, 2.2], [0.35, -0.12, 2.2], [0.55, 0.12, 2.2], [-0.55, 0.12, 2.2],
      [-0.15, -0.08, BLADE_NATIVE_RADIUS], [0.15, -0.08, BLADE_NATIVE_RADIUS],
      [0.22, 0.08, BLADE_NATIVE_RADIUS], [-0.22, 0.08, BLADE_NATIVE_RADIUS],
    ].map((p) => rotY(p as Vec3, deg));
    const base = mesh.positions.length / 3;
    const normal = normalize(rotY([0, 1, 0], deg));
    for (const corner of corners) {
      mesh.positions.push(...corner);
      mesh.normals.push(...normal);
      mesh.colors.push(0.86, 0.88, 0.9);
    }
    const faces = [
      [0, 1, 2, 3], [4, 7, 6, 5], [0, 4, 5, 1], [3, 2, 6, 7], [0, 3, 7, 4], [1, 5, 6, 2],
    ];
    for (const [a, b, c, d] of faces) {
      mesh.indices.push(base + a, base + b, base + c, base + a, base + c, base + d);
    }
  }
}

/** Hyperbolic natural-draft shell. Open at the top, concrete, dark lip. No cone cap. */
function coolingTower(mesh: Mesh): void {
  const h = MODEL_NATIVE_HEIGHT['cooling-tower'];
  const profile = [1, 0.9, 0.78, 0.66, 0.58, 0.53, 0.51, 0.54, 0.62, 0.74, 0.84];
  const baseR = 34;
  const sides = 20;
  for (let i = 0; i < profile.length - 1; i++) {
    const z0 = (h * i) / (profile.length - 1);
    const z1 = (h * (i + 1)) / (profile.length - 1);
    const color = i >= profile.length - 3 ? CONCRETE_DARK : CONCRETE;
    mesh.addFrustum(0, 0, z0, z1, baseR * profile[i], baseR * profile[i + 1], sides, color, false);
  }
}

/** One row of mechanical-draft cells: a long low block with fan shrouds. */
function coolingCell(mesh: Mesh): void {
  const w = 96;
  const d = 18;
  const deck = 11.2;
  mesh.addAabb([-w / 2, -d / 2, 0], [w / 2, d / 2, deck], CELL, CELL_ROOF);
  mesh.addAabb([-w / 2, -d / 2, deck - 0.7], [w / 2, d / 2, deck + 0.15], CELL_EDGE, CELL_EDGE);
  const fans = 8;
  for (let i = 0; i < fans; i++) {
    const x = -w / 2 + ((i + 0.5) * w) / fans;
    addFan(mesh, x, 0, deck, 4.4);
  }
}

/** A square bank of mechanical-draft fans, used when the pad is not a long cell. */
function coolingBank(mesh: Mesh): void {
  const w = 72;
  const d = 72;
  const deck = 11.4;
  mesh.addAabb([-w / 2, -d / 2, 0], [w / 2, d / 2, deck], CELL, CELL_ROOF);
  mesh.addAabb([-w / 2, -d / 2, deck - 0.7], [w / 2, d / 2, deck + 0.15], CELL_EDGE, CELL_EDGE);
  const n = 4;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const x = -w / 2 + ((i + 0.5) * w) / n;
      const y = -d / 2 + ((j + 0.5) * d) / n;
      addFan(mesh, x, y, deck, 5);
    }
  }
}

function addFan(mesh: Mesh, x: number, y: number, z: number, radius: number): void {
  mesh.addFrustum(x, y, z, z + radius * 0.42, radius * 0.86, radius, 12, FAN_RIM, false);
  mesh.addFrustum(x, y, z + radius * 0.04, z + radius * 0.18, radius * 0.68, radius * 0.68, 10, FAN, true);
}

function gasHall(mesh: Mesh): void {
  addIndustrial(mesh, -22, -14, 22, 14, 0, 18);
  mesh.addFrustum(14, 8, 0, 28, 2.1, 1.45, 12, CONCRETE, false);
  mesh.addFrustum(14, 8, 26.2, 28, 1.55, 1.4, 12, FLUE, false);
  mesh.addFrustum(14, -8, 0, 24, 1.7, 1.15, 12, CONCRETE, false);
  mesh.addFrustum(14, -8, 22.4, 24, 1.25, 1.1, 12, FLUE, false);
}

function dam(mesh: Mesh): void {
  mesh.addAabb([-40, -6, 0], [40, 6, MODEL_NATIVE_HEIGHT.dam], CONCRETE, CONCRETE_DARK);
  mesh.addAabb([-36, 6, 0], [36, 16, 8], CONCRETE, CONCRETE_DARK);
}

function battery(mesh: Mesh): void {
  for (let i = 0; i < 4; i++) {
    const x = -18 + i * 12;
    addIndustrial(mesh, x, -4, x + 10, 4, 0, 3.2);
    addIndustrial(mesh, x, 6, x + 10, 14, 0, 3.2);
  }
}

function hall(mesh: Mesh): void {
  const h = MODEL_NATIVE_HEIGHT.hall;
  addIndustrial(mesh, -18, -12, 18, 12, 0, h);
}

function stack(mesh: Mesh): void {
  buildStack(mesh, false);
}

function stackMarked(mesh: Mesh): void {
  buildStack(mesh, true);
}

function buildStack(mesh: Mesh, painted: boolean): void {
  const h = MODEL_NATIVE_HEIGHT.stack;
  const sides = 16;
  mesh.addFrustum(0, 0, 0, 1.4, 6.6, 5.5, sides, CONCRETE, true);
  if (!painted) {
    mesh.addFrustum(0, 0, 0, h * 0.91, 5.2, 3.85, sides, CONCRETE, false);
    mesh.addFrustum(0, 0, h * 0.91, h, 3.9, 3.65, sides, FLUE, false);
    return;
  }
  mesh.addFrustum(0, 0, 0, h * 0.58, 5.2, 4.35, sides, CONCRETE, false);
  const bands: RGB[] = [FAA_WHITE, FAA_RED, FAA_WHITE, FAA_RED];
  const z0 = h * 0.58;
  const z1 = h * 0.92;
  for (let i = 0; i < bands.length; i++) {
    const a = z0 + ((z1 - z0) * i) / bands.length;
    const b = z0 + ((z1 - z0) * (i + 1)) / bands.length;
    const r0 = 4.35 + (3.75 - 4.35) * (i / bands.length);
    const r1 = 4.35 + (3.75 - 4.35) * ((i + 1) / bands.length);
    mesh.addFrustum(0, 0, a, b, r0, r1, sides, bands[i], false);
  }
  mesh.addFrustum(0, 0, h * 0.92, h, 3.75, 3.55, sides, FLUE, false);
}

function boiler(mesh: Mesh): void {
  const h = MODEL_NATIVE_HEIGHT.boiler;
  addIndustrial(mesh, -35, -17, 35, 17, 0, h * 0.74);
  addIndustrial(mesh, -16, -11, 14, 11, h * 0.74, h);
}

/** Dark mottled mound. The edge falls to the ground; there is no brown slab. */
function coalPile(mesh: Mesh): void {
  const hx = 28;
  const hy = 18;
  const nx = 26;
  const ny = 16;
  const mounds = [
    { x: -8, y: -1, r: 15, h: 8 },
    { x: 9, y: 3, r: 12, h: 6.4 },
    { x: 0, y: -6, r: 10, h: 5.2 },
    { x: -3, y: 6, r: 8, h: 4 },
  ];
  const heightAt = (x: number, y: number) => {
    let z = 0;
    for (const mound of mounds) {
      const d = Math.hypot(x - mound.x, y - mound.y) / mound.r;
      if (d < 1) z = Math.max(z, mound.h * (0.5 + 0.5 * Math.cos(d * Math.PI)));
    }
    const edge = Math.max(0, 1 - Math.max(Math.abs(x) / hx, Math.abs(y) / hy) ** 1.7);
    const n = frac(Math.sin(x * 12.17 + y * 4.91) * 43758.5453);
    return z * edge * (0.92 + n * 0.08);
  };
  const grid: Vec3[] = [];
  for (let j = 0; j <= ny; j++) {
    for (let i = 0; i <= nx; i++) {
      const x = -hx + (2 * hx * i) / nx;
      const y = -hy + (2 * hy * j) / ny;
      grid.push([x, y, heightAt(x, y)]);
    }
  }
  const at = (i: number, j: number) => grid[j * (nx + 1) + i];
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      addCoalTri(mesh, at(i, j), at(i + 1, j), at(i + 1, j + 1));
      addCoalTri(mesh, at(i, j), at(i + 1, j + 1), at(i, j + 1));
    }
  }
}

function addCoalTri(mesh: Mesh, a: Vec3, b: Vec3, c: Vec3): void {
  let n = normalize(cross(sub(b, a), sub(c, a)));
  if (n[2] < 0) n = [-n[0], -n[1], -n[2]];
  const geo = cross(sub(b, a), sub(c, a));
  if (geo[0] * n[0] + geo[1] * n[1] + geo[2] * n[2] < 0) {
    mesh.push(a, n, coalColor(a));
    mesh.push(c, n, coalColor(c));
    mesh.push(b, n, coalColor(b));
  } else {
    mesh.push(a, n, coalColor(a));
    mesh.push(b, n, coalColor(b));
    mesh.push(c, n, coalColor(c));
  }
  const i = mesh.positions.length / 3;
  mesh.indices.push(i - 3, i - 2, i - 1);
}

function coalColor(p: Vec3): RGB {
  const n = frac(Math.sin(p[0] * 19.13 + p[1] * 7.77 + p[2] * 3.1) * 43758.5453);
  const lift = 0.015 + n * 0.08 + Math.min(0.045, p[2] * 0.006);
  return [0.1 + lift, 0.095 + lift * 0.8, 0.09 + lift * 0.68];
}

function switchyard(mesh: Mesh): void {
  // A low pad from the OSM footprint. Gantries and bus wires are not invented on the equipment.
  mesh.addBox(0, 0, 1.2, 56, 32, 2.4, [0.42, 0.44, 0.46], [0.34, 0.36, 0.38]);
}

/** Vertical tank: a cylinder with a flat lid. A cone on this mesh was the gray arrow. */
function tank(mesh: Mesh): void {
  const h = MODEL_NATIVE_HEIGHT.tank;
  const r = 8;
  mesh.addFrustum(0, 0, 0, h * 0.94, r, r * 0.97, 16, TANK_WALL, false);
  mesh.addFrustum(0, 0, 0, 0.4, r, r, 16, TANK_WALL, true);
  mesh.addFrustum(0, 0, h * 0.94, h, r * 0.97, r * 0.97, 16, TANK_ROOF, true);
}

/** Long tank laid on its side, so a 3:1 footprint does not become a stretched cone. */
function tankHorizontal(mesh: Mesh): void {
  const radius = MODEL_NATIVE_HEIGHT['tank-horizontal'] / 2;
  mesh.addTubeX(-16, 16, radius, 14, TANK_WALL);
}

function addIndustrial(mesh: Mesh, x0: number, y0: number, x1: number, y1: number, z0: number, z1: number): void {
  mesh.addAabb([x0, y0, z0], [x1, y1, z1], WALL, ROOF);
  const span = Math.min(Math.abs(x1 - x0), Math.abs(y1 - y0));
  const t = Math.max(0.28, span * 0.04);
  for (const [x, y] of [[x0, y0], [x1, y0], [x0, y1], [x1, y1]] as [number, number][]) {
    mesh.addAabb([x - t, y - t, z0], [x + t, y + t, z1], EDGE, EDGE);
  }
  const band = Math.max(0.28, (z1 - z0) * 0.05);
  mesh.addAabb(
    [x0 - t * 0.2, y0 - t * 0.2, z1 - band],
    [x1 + t * 0.2, y1 + t * 0.2, z1 - band * 0.2],
    EDGE,
    EDGE,
  );
}

const BUILDERS: Record<ModelKind, (mesh: Mesh) => void> = {
  lattice,
  monopole,
  'h-frame': hframe,
  'turbine-tower': turbineTower,
  'turbine-nacelle': turbineNacelle,
  'turbine-blades': turbineBlades,
  'cooling-tower': coolingTower,
  'cooling-cell': coolingCell,
  'cooling-bank': coolingBank,
  'gas-hall': gasHall,
  dam,
  battery,
  hall,
  stack,
  'stack-marked': stackMarked,
  boiler,
  coal: coalPile,
  switch: switchyard,
  tank,
  'tank-horizontal': tankHorizontal,
};

export function buildModelMesh(kind: ModelKind): { positions: Float32Array; normals: Float32Array; colors: Float32Array; indices: Uint16Array } {
  const mesh = new Mesh();
  BUILDERS[kind](mesh);
  return {
    positions: Float32Array.from(mesh.positions),
    normals: Float32Array.from(mesh.normals),
    colors: Float32Array.from(mesh.colors),
    indices: Uint16Array.from(mesh.indices),
  };
}

export type StructureModelInput = {
  role: 'stack' | 'cooling' | 'boiler' | 'coal' | 'switch' | 'tank' | 'hall';
  widthM: number;
  depthM: number;
  heightM: number;
  coolingMethod?: string | null;
  painted?: boolean;
  tech?: string | null;
};

/** Which mesh a footprint should wear. Round tall shells stay hyperbolic; long low pads become fan cells. */
export function modelForStructure(input: StructureModelInput): ModelKind {
  if (input.role === 'stack') return input.painted ? 'stack-marked' : 'stack';
  if (input.role === 'cooling') return coolingKind(input);
  if (input.role === 'coal') return 'coal';
  if (input.role === 'switch') return 'switch';
  if (input.role === 'tank') {
    const aspect = Math.max(input.widthM, input.depthM) / Math.max(4, Math.min(input.widthM, input.depthM));
    return aspect >= 1.65 ? 'tank-horizontal' : 'tank';
  }
  if (input.role === 'boiler') {
    if (input.tech === 'Natural Gas' || input.tech === 'Oil') return 'gas-hall';
    if (input.tech === 'Hydro') return 'dam';
    return 'boiler';
  }
  return 'hall';
}

function coolingKind(input: StructureModelInput): ModelKind {
  const method = (input.coolingMethod || '').toLowerCase();
  const span = Math.max(input.widthM, input.depthM);
  const aspect = span / Math.max(4, Math.min(input.widthM, input.depthM));
  const mechanical = method.includes('mechanical') || method.includes('air');
  if (!mechanical && aspect < 1.35 && input.heightM >= 70 && input.heightM > span * 0.65) return 'cooling-tower';
  if (aspect >= 2.4) return 'cooling-cell';
  return 'cooling-bank';
}

function frac(n: number): number {
  return n - Math.floor(n);
}

/**
 * A glTF document with its binary buffer already decoded.
 * ScenegraphLayer post-processes this directly. A blob URL of JSON glTF
 * was arriving as raw accessor indexes, so the position buffer was never
 * a typed array and the model failed to draw.
 */
export type ModelAsset = {
  json: {
    asset: { version: string; generator: string };
    scene: number;
    scenes: { name: string; nodes: number[] }[];
    nodes: { name: string; mesh: number }[];
    meshes: {
      name: string;
      primitives: { attributes: { POSITION: number; NORMAL: number }; indices: number; material: number }[];
    }[];
    materials: { pbrMetallicRoughness: { baseColorFactor: number[]; metallicFactor: number; roughnessFactor: number }; doubleSided: boolean }[];
    buffers: { byteLength: number }[];
    bufferViews: { buffer: number; byteOffset: number; byteLength: number; target: number }[];
    accessors: { bufferView: number; byteOffset: number; componentType: number; count: number; type: string; min?: number[]; max?: number[] }[];
  };
  buffers: { arrayBuffer: ArrayBuffer; byteOffset: number; byteLength: number }[];
  images: [];
};

const assets = new Map<ModelKind, ModelAsset>();

export function modelAsset(kind: ModelKind): ModelAsset {
  const cached = assets.get(kind);
  if (cached) return cached;

  const { positions, normals, indices } = buildModelMesh(kind);
  const posBytes = positions.byteLength;
  const norBytes = normals.byteLength;
  const idxBytes = indices.byteLength;
  const norOff = align4(posBytes);
  const idxOff = align4(norOff + norBytes);
  const total = idxOff + idxBytes;
  const bin = new ArrayBuffer(total);
  const bytes = new Uint8Array(bin);
  bytes.set(new Uint8Array(positions.buffer, positions.byteOffset, posBytes), 0);
  bytes.set(new Uint8Array(normals.buffer, normals.byteOffset, norBytes), norOff);
  bytes.set(new Uint8Array(indices.buffer, indices.byteOffset, idxBytes), idxOff);

  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    minX = Math.min(minX, positions[i]);
    maxX = Math.max(maxX, positions[i]);
    minY = Math.min(minY, positions[i + 1]);
    maxY = Math.max(maxY, positions[i + 1]);
    minZ = Math.min(minZ, positions[i + 2]);
    maxZ = Math.max(maxZ, positions[i + 2]);
  }

  const asset: ModelAsset = {
    json: {
      asset: { version: '2.0', generator: 'tpl-grid3d' },
      scene: 0,
      scenes: [{ name: kind, nodes: [0] }],
      nodes: [{ name: kind, mesh: 0 }],
      meshes: [{
        name: kind,
        primitives: [{
          attributes: { POSITION: 0, NORMAL: 1 },
          indices: 2,
          material: 0,
        }],
      }],
      materials: [{
        pbrMetallicRoughness: {
          baseColorFactor: [1, 1, 1, 1],
          metallicFactor: 0.12,
          roughnessFactor: 0.72,
        },
        doubleSided: true,
      }],
      buffers: [{ byteLength: total }],
      bufferViews: [
        { buffer: 0, byteOffset: 0, byteLength: posBytes, target: 34962 },
        { buffer: 0, byteOffset: norOff, byteLength: norBytes, target: 34962 },
        { buffer: 0, byteOffset: idxOff, byteLength: idxBytes, target: 34963 },
      ],
      accessors: [
        { bufferView: 0, byteOffset: 0, componentType: 5126, count: positions.length / 3, type: 'VEC3', min: [minX, minY, minZ], max: [maxX, maxY, maxZ] },
        { bufferView: 1, byteOffset: 0, componentType: 5126, count: normals.length / 3, type: 'VEC3' },
        { bufferView: 2, byteOffset: 0, componentType: 5123, count: indices.length, type: 'SCALAR' },
      ],
    },
    buffers: [{ arrayBuffer: bin, byteOffset: 0, byteLength: total }],
    images: [],
  };
  assets.set(kind, asset);
  return asset;
}

function align4(n: number): number {
  return (n + 3) & ~3;
}

export function meshHeight(kind: ModelKind): number {
  const { positions } = buildModelMesh(kind);
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 2; i < positions.length; i += 3) {
    minZ = Math.min(minZ, positions[i]);
    maxZ = Math.max(maxZ, positions[i]);
  }
  return maxZ - minZ;
}
