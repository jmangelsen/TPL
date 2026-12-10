import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { GeocodeHit } from "./types.ts";

/**
 * ZIP centroids from the Census Bureau 2024 Gazetteer ZCTA file
 * (2024_Gaz_zcta_national.zip). Public domain. INTPTLONG / INTPTLAT.
 * https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2024_Gazetteer/2024_Gaz_zcta_national.zip
 */
const FILE = fileURLToPath(new URL("../../public/data/geo/zcta-centroids.json", import.meta.url));

const ZIP_ATTRIBUTION = "U.S. Census Bureau Gazetteer (public domain)";

let tablePromise: Promise<Record<string, [number, number]>> | null = null;

function loadTable() {
  if (!tablePromise) {
    tablePromise = readFile(FILE, "utf8").then((text) => JSON.parse(text) as Record<string, [number, number]>);
  }
  return tablePromise;
}

export function zipFromQuery(query: string): string | null {
  const match = query.trim().match(/^(\d{5})(?:-\d{4})?$/);
  return match ? match[1] : null;
}

export async function lookupZip(zip: string): Promise<GeocodeHit | null> {
  const table = await loadTable();
  const center = table[zip];
  if (!center) return null;
  return {
    type: "address",
    id: `zcta:${zip}`,
    label: zip,
    sublabel: "ZIP code centroid",
    center,
    source: "zcta",
    attribution: ZIP_ATTRIBUTION,
    zoom: 12,
  };
}
