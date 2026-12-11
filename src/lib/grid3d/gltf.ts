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
  | 'gas-hall'
  | 'dam'
  | 'battery'
  | 'hall'
  | 'stack'
  | 'boiler'
  | 'coal'
  | 'switch'
  | 'tank';

/** Native height (Z, meters) of each model before uniform scale. */
export const MODEL_NATIVE_HEIGHT: Record<ModelKind, number> = {
  lattice: 40,
  monopole: 32,
  'h-frame': 28,
  'turbine-tower': 80,
  'turbine-nacelle': 3,
  'turbine-blades': 40,
  'cooling-tower': 120,
  'gas-hall': 28,
  dam: 22,
  battery: 4,
  hall: 16,
  stack: 160,
  boiler: 40,
  coal: 8,
  switch: 16,
  tank: 16,
};

/** Plan size of a plant model before non-uniform scale, in meters. */
export const MODEL_FOOTPRINT: Partial<Record<ModelKind, { w: number; d: number }>> = {
  'cooling-tower': { w: 72, d: 72 },
  'gas-hall': { w: 44, d: 28 },
  dam: { w: 80, d: 22 },
  battery: { w: 46, d: 18 },
  hall: { w: 36, d: 24 },
  stack: { w: 12, d: 12 },
  boiler: { w: 70, d: 34 },
  coal: { w: 56, d: 36 },
  switch: { w: 64, d: 40 },
  tank: { w: 22, d: 22 },
};

/** Rotor radius of the blade model, meters. Scale by (diameter / 2) / this. */
export const BLADE_NATIVE_RADIUS = 40;

type Vec3 = [number, number, number];

class Mesh {
  positions: number[] = [];
  normals: number[] = [];
  indices: number[] = [];

  addAabb(min: Vec3, max: Vec3): void {
    const [x0, y0, z0] = min;
    const [x1, y1, z1] = max;
    const corners: Vec3[] = [
      [x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0],
      [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1],
    ];
    const faces: [number, number, number, number, Vec3][] = [
      [0, 1, 2, 3, [0, 0, -1]],
      [4, 7, 6, 5, [0, 0, 1]],
      [0, 4, 5, 1, [0, -1, 0]],
      [3, 2, 6, 7, [0, 1, 0]],
      [0, 3, 7, 4, [-1, 0, 0]],
      [1, 5, 6, 2, [1, 0, 0]],
    ];
    for (const [a, b, c, d, normal] of faces) {
      this.tri(corners[a], corners[b], corners[c], normal);
      this.tri(corners[a], corners[c], corners[d], normal);
    }
  }

  addBox(cx: number, cy: number, cz: number, sx: number, sy: number, sz: number): void {
    this.addAabb(
      [cx - sx / 2, cy - sy / 2, cz - sz / 2],
      [cx + sx / 2, cy + sy / 2, cz + sz / 2],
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
      this.push(start[i], n);
    }
    for (let i = 0; i < 4; i++) {
      const n = normalize(sub(end[i], b));
      this.push(end[i], n);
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

  /** Vertical frustum. Z-up, centered on x/y. */
  addFrustum(cx: number, cy: number, z0: number, z1: number, r0: number, r1: number, sides = 8): void {
    const base = this.positions.length / 3;
    const ring = (z: number, r: number) => {
      for (let i = 0; i < sides; i++) {
        const a = (i / sides) * Math.PI * 2;
        const x = Math.cos(a);
        const y = Math.sin(a);
        this.push([cx + x * r, cy + y * r, z], [x, y, 0]);
      }
    };
    ring(z0, r0);
    ring(z1, r1);
    for (let i = 0; i < sides; i++) {
      const n = (i + 1) % sides;
      this.indices.push(base + i, base + n, base + sides + n, base + i, base + sides + n, base + sides + i);
    }
    const cap = (z: number, r: number, up: boolean) => {
      const center = this.positions.length / 3;
      this.push([cx, cy, z], [0, 0, up ? 1 : -1]);
      const start = this.positions.length / 3;
      for (let i = 0; i < sides; i++) {
        const a = (i / sides) * Math.PI * 2;
        this.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r, z], [0, 0, up ? 1 : -1]);
      }
      for (let i = 0; i < sides; i++) {
        const n = (i + 1) % sides;
        this.indices.push(center, start + (up ? i : n), start + (up ? n : i));
      }
    };
    cap(z0, r0, false);
    cap(z1, r1, true);
  }

  private tri(a: Vec3, b: Vec3, c: Vec3, normal: Vec3): void {
    this.push(a, normal);
    this.push(b, normal);
    this.push(c, normal);
    const i = this.positions.length / 3;
    this.indices.push(i - 3, i - 2, i - 1);
  }

  private push(p: Vec3, n: Vec3): void {
    this.positions.push(p[0], p[1], p[2]);
    this.normals.push(n[0], n[1], n[2]);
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
    [[-4, -4, 0], [-1.15, -1.15, h]],
    [[4, -4, 0], [1.15, -1.15, h]],
    [[4, 4, 0], [1.15, 1.15, h]],
    [[-4, 4, 0], [-1.15, 1.15, h]],
  ];
  for (const [a, b] of legs) mesh.addBeam(a, b, 0.46);
  for (const z of [10, 20, 30]) {
    const t = z / h;
    const w = 4 + (1.15 - 4) * t;
    const ring: Vec3[] = [[-w, -w, z], [w, -w, z], [w, w, z], [-w, w, z]];
    for (let i = 0; i < 4; i++) mesh.addBeam(ring[i], ring[(i + 1) % 4], 0.28);
    mesh.addBeam(ring[0], ring[2], 0.2);
    mesh.addBeam(ring[1], ring[3], 0.2);
  }
  const armZ = h * 0.84;
  mesh.addBox(0, 0, armZ, 16, 0.45, 0.55);
  mesh.addBox(0, 0, armZ - 4, 11, 0.35, 0.4);
}

function monopole(mesh: Mesh): void {
  const h = MODEL_NATIVE_HEIGHT.monopole;
  mesh.addFrustum(0, 0, 0, h, 0.85, 0.32, 8);
  for (const z of [h * 0.9, h * 0.78, h * 0.66]) mesh.addBox(0, 0, z, 7.5, 0.28, 0.32);
}

function hframe(mesh: Mesh): void {
  const h = MODEL_NATIVE_HEIGHT['h-frame'];
  mesh.addFrustum(-4.2, 0, 0, h, 0.55, 0.28, 6);
  mesh.addFrustum(4.2, 0, 0, h, 0.55, 0.28, 6);
  mesh.addBox(0, 0, h * 0.93, 10.2, 0.4, 0.5);
  mesh.addBox(0, 0, h * 0.55, 8.4, 0.28, 0.32);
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
    for (const corner of corners) mesh.positions.push(...corner), mesh.normals.push(...normal);
    const faces = [
      [0, 1, 2, 3], [4, 7, 6, 5], [0, 4, 5, 1], [3, 2, 6, 7], [0, 3, 7, 4], [1, 5, 6, 2],
    ];
    for (const [a, b, c, d] of faces) {
      mesh.indices.push(base + a, base + b, base + c, base + a, base + c, base + d);
    }
  }
}

function coolingTower(mesh: Mesh): void {
  const h = MODEL_NATIVE_HEIGHT['cooling-tower'];
  const profile = [1, 0.78, 0.62, 0.52, 0.48, 0.52, 0.66, 0.8];
  const baseR = 36;
  for (let i = 0; i < profile.length - 1; i++) {
    const z0 = (h * i) / (profile.length - 1);
    const z1 = (h * (i + 1)) / (profile.length - 1);
    mesh.addFrustum(0, 0, z0, z1, baseR * profile[i], baseR * profile[i + 1], 10);
  }
}

function gasHall(mesh: Mesh): void {
  mesh.addAabb([-22, -14, 0], [22, 14, 16]);
  mesh.addFrustum(14, 8, 0, 28, 2.2, 1.5, 8);
  mesh.addFrustum(14, -8, 0, 24, 1.8, 1.2, 8);
}

function dam(mesh: Mesh): void {
  mesh.addAabb([-40, -6, 0], [40, 6, MODEL_NATIVE_HEIGHT.dam]);
  mesh.addAabb([-36, 6, 0], [36, 16, 8]);
}

function battery(mesh: Mesh): void {
  for (let i = 0; i < 4; i++) {
    const x = -18 + i * 12;
    mesh.addAabb([x, -4, 0], [x + 10, 4, 3.2]);
    mesh.addAabb([x, 6, 0], [x + 10, 14, 3.2]);
  }
}

function hall(mesh: Mesh): void {
  mesh.addAabb([-18, -12, 0], [18, 12, MODEL_NATIVE_HEIGHT.hall]);
  mesh.addAabb([-8, -12, 16], [8, 12, 20]);
}

function stack(mesh: Mesh): void {
  const h = MODEL_NATIVE_HEIGHT.stack;
  mesh.addFrustum(0, 0, 0, h * 0.82, 5.4, 3.6, 10);
  mesh.addFrustum(0, 0, h * 0.82, h, 3.8, 4.6, 10);
  mesh.addBox(0, 0, h * 0.04, 14, 14, 1.2);
}

function boiler(mesh: Mesh): void {
  const h = MODEL_NATIVE_HEIGHT.boiler;
  mesh.addAabb([-35, -17, 0], [35, 17, h * 0.72]);
  mesh.addAabb([-22, -17, h * 0.72], [18, 17, h]);
  mesh.addAabb([18, -8, h * 0.72], [32, 8, h * 0.92]);
}

function coalPile(mesh: Mesh): void {
  mesh.addAabb([-28, -18, 0], [28, 18, 1.2]);
  mesh.addFrustum(-12, -4, 1.2, 8, 10, 2.5, 8);
  mesh.addFrustum(8, 3, 1.2, 6.5, 8, 2, 8);
  mesh.addFrustum(0, -8, 1.2, 5, 7, 1.8, 8);
}

function switchyard(mesh: Mesh): void {
  const h = MODEL_NATIVE_HEIGHT.switch;
  for (const y of [-14, 0, 14]) {
    mesh.addFrustum(-28, y, 0, h, 0.55, 0.35, 4);
    mesh.addFrustum(28, y, 0, h, 0.55, 0.35, 4);
    mesh.addBox(0, y, h * 0.92, 58, 0.35, 0.45);
    mesh.addBox(0, y, h * 0.55, 58, 0.2, 0.25);
  }
  for (const x of [-14, 0, 14]) mesh.addBox(x, 0, 1.2, 6, 22, 2.4);
}

function tank(mesh: Mesh): void {
  const h = MODEL_NATIVE_HEIGHT.tank;
  mesh.addFrustum(0, 0, 0, h * 0.86, 10, 10, 10);
  mesh.addFrustum(0, 0, h * 0.86, h, 10, 2, 10);
}

const BUILDERS: Record<ModelKind, (mesh: Mesh) => void> = {
  lattice,
  monopole,
  'h-frame': hframe,
  'turbine-tower': turbineTower,
  'turbine-nacelle': turbineNacelle,
  'turbine-blades': turbineBlades,
  'cooling-tower': coolingTower,
  'gas-hall': gasHall,
  dam,
  battery,
  hall,
  stack,
  boiler,
  coal: coalPile,
  switch: switchyard,
  tank,
};

export function buildModelMesh(kind: ModelKind): { positions: Float32Array; normals: Float32Array; indices: Uint16Array } {
  const mesh = new Mesh();
  BUILDERS[kind](mesh);
  return {
    positions: Float32Array.from(mesh.positions),
    normals: Float32Array.from(mesh.normals),
    indices: Uint16Array.from(mesh.indices),
  };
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
