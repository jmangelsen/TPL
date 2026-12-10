import type { GeoFeature } from "./cache.ts";
import { fetchJson } from "./http.ts";
import { normalizeGeometry } from "./geometry.ts";

interface ArcGeoJson {
  features?: Array<{ geometry?: unknown; properties?: Record<string, unknown> }>;
  error?: { message?: string; details?: string[] };
}

/**
 * Page an ArcGIS layer query as GeoJSON in WGS84.
 * `layerUrl` is the layer endpoint without `/query`.
 */
export async function queryArcGis(layerUrl: string, outFields: string, timeoutMs = 40_000): Promise<GeoFeature[]> {
  const features: GeoFeature[] = [];
  const pageSize = 2000;
  for (let page = 0; page < 15; page++) {
    const offset = page * pageSize;
    const url =
      `${layerUrl}/query?where=1%3D1&outFields=${encodeURIComponent(outFields)}` +
      `&returnGeometry=true&outSR=4326&f=geojson&resultRecordCount=${pageSize}&resultOffset=${offset}`;
    const json = await fetchJson<ArcGeoJson>(url, timeoutMs);
    if (json.error) {
      throw new Error(json.error.message || json.error.details?.join("; ") || "ArcGIS query failed");
    }
    const batch = json.features ?? [];
    for (const feature of batch) {
      const geometry = normalizeGeometry(feature.geometry);
      if (!geometry) continue;
      features.push({ type: "Feature", geometry, properties: feature.properties ?? {} });
    }
    if (batch.length < pageSize) break;
  }
  return features;
}
