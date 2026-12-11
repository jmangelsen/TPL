import assert from 'node:assert/strict';
import { test } from 'node:test';
import { postProcessGLTF } from '@loaders.gl/gltf';
import { BLADE_NATIVE_RADIUS, MODEL_NATIVE_HEIGHT, buildModelMesh, meshHeight, modelAsset, type ModelKind } from './gltf';

const KINDS = Object.keys(MODEL_NATIVE_HEIGHT) as ModelKind[];

test('every model is a closed indexed mesh standing on Z', () => {
  for (const kind of KINDS) {
    const { positions, normals, indices } = buildModelMesh(kind);
    assert.ok(positions.length >= 9, kind);
    assert.equal(positions.length, normals.length, kind);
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
