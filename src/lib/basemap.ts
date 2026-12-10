import { setWorkerUrl } from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";

setWorkerUrl(workerUrl);

/** Dark basemap that does not require a Mapbox access token. */
export const BASEMAP_STYLE = "https://tiles.openfreemap.org/styles/dark";
