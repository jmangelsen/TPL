import assert from 'node:assert/strict';
import { test } from 'node:test';
import { postProcessGLTF } from '@loaders.gl/gltf';
import { BLADE_NATIVE_RADIUS, MODEL_NATIVE_HEIGHT, buildModelMesh, meshHeight, modelAsset, modelForStructure, type ModelKind } from './gltf';

const KINDS = Object.keys(MODEL_NATIVE_HEIGHT) as ModelKind[];

test('every model is a closed indexed mesh standing on Z', () => {
  for (const kind of KINDS) {
    const { positions, normals, colors, indices } = buildModelMesh(kind);
    assert.ok(positions.length >= 9, kind);
    assert.equal(positions.length, normals.length, kind);
    assert.equal(positions.length, colors.length, kind);
    assert.ok(indices.length < 65535, kind);
    assert.ok(indices.length >= 3, kind);
    let max = 0;
    for (const index of indices) {
      assert.ok(index >= 0, kind);
      max = Math.max(max, index);
    }
    assert.ok(max < positions.length / 3, kind);
    const height = meshHeight(kind);
    assert.ok(height > 1, `${kind} height ${height}`);
  }
});

test('tower and turbine heights match the native sizes used for scaling', () => {
  for (const kind of ['lattice', 'monopole', 'h-frame', 'turbine-tower', 'cooling-tower'] as ModelKind[]) {
    const height = meshHeight(kind);
    assert.ok(Math.abs(height - MODEL_NATIVE_HEIGHT[kind]) < 0.6, `${kind} ${height}`);
  }
  const blades = buildModelMesh('turbine-blades');
  let maxR = 0;
  for (let i = 0; i < blades.positions.length; i += 3) {
    maxR = Math.max(maxR, Math.hypot(blades.positions[i], blades.positions[i + 2]));
  }
  assert.ok(Math.abs(maxR - BLADE_NATIVE_RADIUS) < 1.5, `blade radius ${maxR}`);
});

test('building walls face outward and the roof is darker than the siding', () => {
  const { positions, normals, colors } = buildModelMesh('hall');
  let maxX = 0;
  for (let i = 0; i < positions.length; i += 3) maxX = Math.max(maxX, Math.abs(positions[i]));
  let wall = 0;
  let roof = 1;
  let outer = 0;
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i];
    const z = positions[i + 2];
    const nx = normals[i];
    const nz = normals[i + 2];
    if (Math.abs(Math.abs(x) - maxX) < 0.05 && Math.abs(nx) > 0.5) {
      assert.ok(nx * x > 0, 'outer wall normal');
      outer += 1;
    }
    if (Math.abs(nx) > 0.8 && colors[i] > wall) wall = colors[i];
    if (nz > 0.8 && z > 14 && colors[i] < roof) roof = colors[i];
  }
  assert.ok(outer > 4);
  assert.ok(wall > 0.8);
  assert.ok(roof < wall - 0.2);
  assert.ok(roof > 0.5);
});

test('mechanical cells are low blocks with fans, and a tall round shell stays hyperbolic', () => {
  assert.equal(modelForStructure({ role: 'cooling', widthM: 123, depthM: 22, heightM: 15, coolingMethod: 'mechanical_draft' }), 'cooling-cell');
  assert.equal(modelForStructure({ role: 'cooling', widthM: 110, depthM: 108, heightM: 15, coolingMethod: 'mechanical_draft' }), 'cooling-bank');
  assert.equal(modelForStructure({ role: 'cooling', widthM: 90, depthM: 88, heightM: 140 }), 'cooling-tower');
  assert.equal(modelForStructure({ role: 'tank', widthM: 62, depthM: 21, heightM: 51 }), 'tank-horizontal');
  assert.equal(modelForStructure({ role: 'tank', widthM: 17, depthM: 17, heightM: 45 }), 'tank');
  assert.equal(modelForStructure({ role: 'stack', widthM: 12, depthM: 12, heightM: 154, painted: false }), 'stack');
  assert.equal(modelForStructure({ role: 'stack', widthM: 12, depthM: 12, heightM: 154, painted: true }), 'stack-marked');

  const cell = buildModelMesh('cooling-cell');
  let fan = 0;
  for (let i = 2; i < cell.positions.length; i += 3) if (cell.positions[i] > 11.6) fan += 1;
  assert.ok(fan > 20);
  assert.ok(meshHeight('cooling-cell') < 16);

  const shell = buildModelMesh('cooling-tower');
  let top = 0;
  for (let i = 2; i < shell.positions.length; i += 3) if (shell.positions[i] > 110) top += 1;
  assert.ok(top > 10);
  assert.ok(meshHeight('cooling-tower') > 100);
});

test('stacks are concrete with a dark crown, and red banding is only on a marked stack', () => {
  const plain = colorNearTop('stack');
  assert.ok(plain.top < plain.mid - 0.2);
  assert.ok(plain.red < 0.05);
  const marked = colorNearTop('stack-marked');
  assert.ok(marked.red > 0.2);
});

test('the coal yard is a dark mound, not a flat brown slab', () => {
  const { positions, colors } = buildModelMesh('coal');
  let maxZ = 0;
  let edgeZ = 0;
  let edgeN = 0;
  let r = 0;
  let b = 0;
  let n = 0;
  for (let i = 0; i < positions.length; i += 3) {
    const z = positions[i + 2];
    maxZ = Math.max(maxZ, z);
    if (Math.abs(positions[i]) > 26 || Math.abs(positions[i + 1]) > 16) {
      edgeZ += z;
      edgeN += 1;
    }
    r += colors[i];
    b += colors[i + 2];
    n += 1;
  }
  assert.ok(maxZ > 5);
  assert.ok(edgeN > 0 && edgeZ / edgeN < 1.2);
  assert.ok(r / n < 0.22);
  assert.ok(r / n - b / n < 0.06);
});

function colorNearTop(kind: ModelKind): { top: number; mid: number; red: number } {
  const { positions, colors } = buildModelMesh(kind);
  let top = 0;
  let topN = 0;
  let mid = 0;
  let midN = 0;
  let red = 0;
  for (let i = 0; i < positions.length; i += 3) {
    const z = positions[i + 2];
    if (z > 155) {
      top += colors[i];
      topN += 1;
    } else if (z < 2) {
      mid += colors[i];
      midN += 1;
    }
    if (colors[i] > colors[i + 1] + 0.25) red += 1;
  }
  return { top: top / Math.max(1, topN), mid: mid / Math.max(1, midN), red: red / (positions.length / 3) };
}

test('each model asset decodes to a typed position buffer', () => {
  for (const kind of KINDS) {
    const asset = modelAsset(kind);
    assert.equal(asset.json.meshes[0].name, kind);
    assert.ok(asset.buffers[0].byteLength > 0, kind);
    const processed = postProcessGLTF(asset);
    const primitive = processed.meshes[0].primitives[0];
    const position = primitive.attributes.POSITION.value;
    assert.ok(position instanceof Float32Array, kind);
    assert.ok(position.length >= 9, kind);
    assert.ok(primitive.indices.value instanceof Uint16Array, kind);
    assert.ok(primitive.indices.value.length < 65536, kind);
  }
});
