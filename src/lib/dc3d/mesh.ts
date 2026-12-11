/**
 * Unit box, base on z=0, footprint from -0.5 to 0.5 in x/y.
 * SimpleMeshLayer scales it in meters and instances it for cooling units,
 * generators, and transformer boxes.
 */
export function unitBoxMesh(): {
  attributes: {
    positions: { value: Float32Array; size: number };
    normals: { value: Float32Array; size: number };
  };
  indices: { value: Uint16Array; size: number };
} {
  const faces: [number, number, number, number[][]][] = [
    // nx, ny, nz, four corners
    [0, 0, 1, [[-0.5, -0.5, 1], [0.5, -0.5, 1], [0.5, 0.5, 1], [-0.5, 0.5, 1]]],
    [0, 0, -1, [[-0.5, 0.5, 0], [0.5, 0.5, 0], [0.5, -0.5, 0], [-0.5, -0.5, 0]]],
    [0, 1, 0, [[-0.5, 0.5, 0], [-0.5, 0.5, 1], [0.5, 0.5, 1], [0.5, 0.5, 0]]],
    [0, -1, 0, [[0.5, -0.5, 0], [0.5, -0.5, 1], [-0.5, -0.5, 1], [-0.5, -0.5, 0]]],
    [1, 0, 0, [[0.5, -0.5, 0], [0.5, 0.5, 0], [0.5, 0.5, 1], [0.5, -0.5, 1]]],
    [-1, 0, 0, [[-0.5, 0.5, 0], [-0.5, -0.5, 0], [-0.5, -0.5, 1], [-0.5, 0.5, 1]]],
  ];
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  let v = 0;
  for (const [nx, ny, nz, corners] of faces) {
    for (const c of corners) {
      positions.push(c[0], c[1], c[2]);
      normals.push(nx, ny, nz);
    }
    indices.push(v, v + 1, v + 2, v, v + 2, v + 3);
    v += 4;
  }
  return {
    attributes: {
      positions: { value: new Float32Array(positions), size: 3 },
      normals: { value: new Float32Array(normals), size: 3 },
    },
    indices: { value: new Uint16Array(indices), size: 1 },
  };
}
