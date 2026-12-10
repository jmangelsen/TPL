import { setWorkerUrl } from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";

setWorkerUrl(workerUrl);

/** Dark basemap that does not require a Mapbox access token. */
export const BASEMAP_STYLE = "https://tiles.openfreemap.org/styles/dark";

/** SDF diamond used for data-center symbols. 64px at pixelRatio 2 → 32px at icon-size 1. */
export const DC_DIAMOND_ID = "tpl-dc-diamond";

type ImageMap = {
  hasImage: (id: string) => boolean;
  addImage: (id: string, image: { width: number; height: number; data: Uint8Array }, options?: { sdf?: boolean; pixelRatio?: number }) => void;
  setMissingStyleImageResolver?: (resolver: ((id: string) => void | Promise<void>) | null) => void;
};

/** Filled diamond, white so an SDF icon-color can tint it. */
export function diamondIcon(size = 64): { width: number; height: number; data: Uint8Array } {
  const data = new Uint8Array(size * size * 4);
  const c = (size - 1) / 2;
  const radius = c - size * 0.08;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = Math.abs(x - c) / radius + Math.abs(y - c) / radius;
      if (d <= 1) {
        const edge = d > 0.78 ? Math.max(0, (1 - d) / 0.22) : 1;
        const i = (y * size + x) * 4;
        data[i] = 255;
        data[i + 1] = 255;
        data[i + 2] = 255;
        data[i + 3] = Math.round(255 * edge);
      }
    }
  }
  return { width: size, height: size, data };
}

export function ensureDiamondImage(map: ImageMap, id = DC_DIAMOND_ID) {
  if (!map.hasImage(id)) map.addImage(id, diamondIcon(), { sdf: true, pixelRatio: 2 });
  return id;
}

/**
 * OpenFreeMap's dark style paints town/city dots with the Mapbox sprite id
 * "circle-11", which that sprite does not ship. Register the image before
 * MapLibre warns that it could not be loaded.
 */
function circle11(): { width: number; height: number; data: Uint8Array } {
  const size = 11;
  const data = new Uint8Array(size * size * 4);
  const c = (size - 1) / 2;
  const r = 4.2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x - c, y - c);
      if (d <= r) {
        const a = d > r - 1 ? Math.max(0, r - d) : 1;
        const i = (y * size + x) * 4;
        data[i] = 176;
        data[i + 1] = 186;
        data[i + 2] = 196;
        data[i + 3] = Math.round(210 * a);
      }
    }
  }
  return { width: size, height: size, data };
}

export function installMissingStyleImages(map: ImageMap) {
  const dot = circle11();
  map.setMissingStyleImageResolver?.(async (id: string) => {
    if (id === "circle-11" && !map.hasImage("circle-11")) map.addImage("circle-11", dot);
  });
}
