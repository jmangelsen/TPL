/**
 * Building meshes keep a `position` attribute. Cesium's combine step reads
 * `attributes.position.values` to stamp batch ids, then encodes that attribute
 * into `position3DHigh` / `position3DLow`. Encoding first deletes `position`
 * and the render crashes with "Cannot read properties of undefined (reading 'values')".
 */

import * as Cesium from 'cesium';
import type { MeshDraft } from './masses';

export function createMassGeometry(
  mesh: MeshDraft,
  color: { red: number; green: number; blue: number; alpha: number },
): Cesium.Geometry | undefined {
  if (mesh.indices.length < 3 || mesh.indices.length % 3 !== 0) return undefined;
  if (mesh.positions.length < 9 || mesh.positions.length % 3 !== 0) return undefined;
  const vertexCount = mesh.positions.length / 3;
  for (const value of mesh.positions) {
    if (!Number.isFinite(value)) return undefined;
  }
  for (const index of mesh.indices) {
    if (!Number.isInteger(index) || index < 0 || index >= vertexCount) return undefined;
  }
  const positions = new Float64Array(mesh.positions);
  const bytes = new Uint8Array(vertexCount * 4);
  const r = Math.round(Cesium.Math.clamp(color.red, 0, 1) * 255);
  const g = Math.round(Cesium.Math.clamp(color.green, 0, 1) * 255);
  const b = Math.round(Cesium.Math.clamp(color.blue, 0, 1) * 255);
  const a = Math.round(Cesium.Math.clamp(color.alpha, 0, 1) * 255);
  for (let i = 0; i < vertexCount; i++) {
    const o = i * 4;
    bytes[o] = r;
    bytes[o + 1] = g;
    bytes[o + 2] = b;
    bytes[o + 3] = a;
  }
  const geometry = new Cesium.Geometry({
    attributes: {
      position: new Cesium.GeometryAttribute({
        componentDatatype: Cesium.ComponentDatatype.DOUBLE,
        componentsPerAttribute: 3,
        values: positions,
      }),
      color: new Cesium.GeometryAttribute({
        componentDatatype: Cesium.ComponentDatatype.UNSIGNED_BYTE,
        componentsPerAttribute: 4,
        normalize: true,
        values: bytes,
      }),
    } as Cesium.GeometryAttributes,
    indices: vertexCount > 65535 ? new Uint32Array(mesh.indices) : new Uint16Array(mesh.indices),
    primitiveType: Cesium.PrimitiveType.TRIANGLES,
    boundingSphere: Cesium.BoundingSphere.fromVertices(positions),
  });
  const position = geometry.attributes.position;
  const painted = geometry.attributes.color;
  if (!position?.values || position.values.length !== vertexCount * 3) return undefined;
  if (!painted?.values || painted.values.length !== vertexCount * 4) return undefined;
  if (!geometry.indices || geometry.indices.length !== mesh.indices.length) return undefined;
  return geometry;
}
