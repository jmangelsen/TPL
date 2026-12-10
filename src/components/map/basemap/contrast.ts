import type { Map as MaplibreMap } from "maplibre-gl";
import { TX_BAND_DEFS } from "../../../lib/gridTheme";

/** Dark casing and stronger halos so lines and labels stay readable on imagery. */
export function applyImageryContrast(map: MaplibreMap, satellite: boolean) {
  if (map.getLayer("plants-labels")) {
    map.setPaintProperty("plants-labels", "text-halo-width", satellite ? 1.8 : 1.25);
    map.setPaintProperty("plants-labels", "text-halo-color", satellite ? "#000000" : "#05070a");
  }
  if (map.getLayer("tx-voltage-labels")) {
    map.setPaintProperty("tx-voltage-labels", "text-halo-width", satellite ? 2 : 1.5);
    map.setPaintProperty("tx-voltage-labels", "text-halo-color", satellite ? "#000000" : "#0B1220");
  }
  for (const band of TX_BAND_DEFS) {
    const coreOpacity = band.id === "69-99" ? 0.6 : (band.id === "100-229" || band.id === "230-344" ? 0.8 : 0.95);
    const core = `tx-${band.id}`;
    const glow = `tx-glow-${band.id}`;
    if (map.getLayer(core)) {
      map.setPaintProperty(core, "line-opacity", satellite ? Math.max(coreOpacity, 0.92) : coreOpacity);
    }
    if (map.getLayer(glow)) {
      map.setPaintProperty(glow, "line-color", satellite ? "#061018" : band.color);
      map.setPaintProperty(glow, "line-opacity", satellite ? 0.7 : band.glow);
    }
  }
  if (map.getLayer("water-lakes-fill")) {
    map.setPaintProperty("water-lakes-fill", "fill-color", satellite ? "#1a4a66" : "#1F3340");
    map.setPaintProperty("water-lakes-fill", "fill-opacity", satellite ? 0.42 : 0.85);
  }
  if (map.getLayer("water-rivers")) {
    map.setPaintProperty("water-rivers", "line-color", satellite ? "#7ec8e3" : "#3A6178");
    map.setPaintProperty("water-rivers", "line-opacity", satellite ? 0.85 : 0.55);
  }
}
