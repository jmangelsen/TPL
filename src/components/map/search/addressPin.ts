import type { Map as MaplibreMap } from "maplibre-gl";
import { Marker } from "maplibre-gl";

let marker: Marker | null = null;

/** Drop a temporary pin. The next pin, or clearAddressPin, removes it. */
export function dropAddressPin(map: MaplibreMap, center: [number, number]) {
  marker?.remove();
  const el = document.createElement("div");
  el.className = "tpl-address-pin";
  el.title = "Search pin";
  marker = new Marker({ element: el, anchor: "center" }).setLngLat(center).addTo(map);
}

export function clearAddressPin() {
  marker?.remove();
  marker = null;
}
