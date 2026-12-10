import type { Map as MaplibreMap } from "maplibre-gl";
import { TX_BAND_DEFS } from "../../../lib/gridTheme";
import { WATER_LAYER_IDS } from "../../../lib/waterLayerConfig";

/** TPL overlays, bottom to top. Basemap rasters are inserted before the first one that exists. */
const OVERLAY_IDS = [
  ...WATER_LAYER_IDS,
  "water-rivers-hit",
  "outage-affected-glow",
  "outage-affected-core",
  "outage-reported-glow",
  "outage-reported-core",
  "live-drought-fill",
  "live-stress-fill",
  "live-stress-line",
  "live-alerts-fill",
  "live-alerts-line",
  "live-fires-fill",
  "live-fires-line",
  "live-psps-fill",
  "live-psps-line",
  "live-outages-fill",
  "live-outages-line",
  "live-outage-halo",
  "live-outage-points",
  ...[...TX_BAND_DEFS].reverse().flatMap((band) => [`tx-glow-${band.id}`, `tx-${band.id}`]),
  "tx-voltage-labels",
  "substations-glow",
  "substations-fill",
  "substations-hit",
  "data-centers-halo",
  "data-centers-fill",
  "plants-halo",
  "plants-fill",
  "plants-hit",
  "tx-highlighted-glow",
  "tx-highlighted",
  "substations-highlighted",
  "plants-labels",
];

export function firstOverlayId(map: MaplibreMap): string | undefined {
  return OVERLAY_IDS.find((id) => map.getLayer(id));
}
