import type { Map as MaplibreMap } from "maplibre-gl";
import { applyImageryContrast } from "./contrast";
import { firstOverlayId } from "./order";

export const BASEMAP_STORAGE_KEY = "tpl.map.basemap";
export const USGS_IMAGERY_SOURCE = "tpl-usgs-imagery";
export const USGS_IMAGERY_LAYER = "tpl-usgs-imagery";

/** ArcGIS tile order is z / y / x. Public domain, no key. */
export const USGS_IMAGERY_TILES = [
  "https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}",
];

export type BasemapMode = "map" | "satellite";

export function readBasemap(): BasemapMode {
  try {
    return localStorage.getItem(BASEMAP_STORAGE_KEY) === "satellite" ? "satellite" : "map";
  } catch {
    return "map";
  }
}

export function writeBasemap(mode: BasemapMode) {
  try {
    localStorage.setItem(BASEMAP_STORAGE_KEY, mode);
  } catch {
    /* private mode */
  }
}

/**
 * Show or hide USGS imagery as a raster under the TPL overlays.
 * The vector style stays loaded. This does not call setStyle, so overlay
 * visibility and filters are left alone.
 */
export function syncImagery(map: MaplibreMap, satellite: boolean) {
  if (!map.getSource(USGS_IMAGERY_SOURCE)) {
    map.addSource(USGS_IMAGERY_SOURCE, {
      type: "raster",
      tiles: USGS_IMAGERY_TILES,
      tileSize: 256,
      maxzoom: 18,
      attribution: "Imagery: USGS The National Map",
    });
  }
  if (!map.getLayer(USGS_IMAGERY_LAYER)) {
    map.addLayer(
      {
        id: USGS_IMAGERY_LAYER,
        type: "raster",
        source: USGS_IMAGERY_SOURCE,
        layout: { visibility: satellite ? "visible" : "none" },
        paint: { "raster-fade-duration": 300, "raster-opacity": 1 },
      },
      firstOverlayId(map),
    );
  } else {
    map.setLayoutProperty(USGS_IMAGERY_LAYER, "visibility", satellite ? "visible" : "none");
    const before = firstOverlayId(map);
    if (before) map.moveLayer(USGS_IMAGERY_LAYER, before);
  }
  applyImageryContrast(map, satellite);
}
