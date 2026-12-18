/**
 * Terrarium tiles as a Cesium heightmap. No Cesium ion terrain.
 * Row 0 is north, which is the order HeightmapTerrainData expects.
 */

import * as Cesium from 'cesium';
import {
  TERRARIUM_SAMPLE,
  cropHeights,
  decodeTerrarium,
  parentSample,
  resampleHeights,
  terrariumTileUrl,
} from './terrarium';
import { TERRARIUM_CREDIT } from './style';

const cache = new Map<string, Float32Array>();

async function fetchHeights(z: number, x: number, y: number): Promise<Float32Array | null> {
  const key = `${z}/${x}/${y}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const response = await fetch(terrariumTileUrl(z, x, y));
  if (!response.ok) return null;
  const blob = await response.blob();
  const bitmap = await createImageBitmap(blob);
  try {
    if (bitmap.width < 2 || bitmap.width !== bitmap.height) return null;
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(bitmap, 0, 0);
    const image = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
    const grid = decodeTerrarium(image.data, bitmap.width, bitmap.height);
    cache.set(key, grid);
    if (cache.size > 180) {
      const oldest = cache.keys().next().value;
      if (oldest) cache.delete(oldest);
    }
    return grid;
  } finally {
    bitmap.close();
  }
}

export function createTerrariumTerrain(): Cesium.CustomHeightmapTerrainProvider {
  return new Cesium.CustomHeightmapTerrainProvider({
    width: TERRARIUM_SAMPLE,
    height: TERRARIUM_SAMPLE,
    tilingScheme: new Cesium.WebMercatorTilingScheme(),
    credit: TERRARIUM_CREDIT,
    callback: (x, y, level) => {
      const sample = parentSample(level, x, y);
      if (!sample) return undefined;
      return fetchHeights(sample.z, sample.x, sample.y).then((grid) => {
        if (!grid) throw new Error('terrarium tile missing');
        const size = Math.round(Math.sqrt(grid.length));
        if (sample.u0 === 0 && sample.v0 === 0 && sample.u1 === 1 && sample.v1 === 1) {
          return resampleHeights(grid, size, TERRARIUM_SAMPLE);
        }
        return cropHeights(grid, size, sample.u0, sample.v0, sample.u1, sample.v1, TERRARIUM_SAMPLE);
      });
    },
  });
}
