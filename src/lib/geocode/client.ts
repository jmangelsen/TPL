import type { AddressSuggestion } from "./types";

const ZIP_ATTRIBUTION = "U.S. Census Bureau Gazetteer (public domain)";

let table: Record<string, [number, number]> | null = null;
let loading: Promise<void> | null = null;

/** Load the static ZCTA centroid file once. ZIP lookup then stays local. */
export function preloadZcta() {
  if (table) return Promise.resolve();
  if (!loading) {
    loading = fetch("/data/geo/zcta-centroids.json")
      .then((res) => {
        if (!res.ok) throw new Error(`ZCTA file HTTP ${res.status}`);
        return res.json() as Promise<Record<string, [number, number]>>;
      })
      .then((data) => {
        table = data;
      })
      .catch((error) => {
        loading = null;
        console.error("[geocode] ZCTA centroids failed to load", error);
      });
  }
  return loading;
}

export async function localZip(zip: string): Promise<AddressSuggestion | null> {
  await preloadZcta();
  const center = table?.[zip];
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

export async function suggestAddresses(query: string): Promise<{ results: AddressSuggestion[]; note: string | null }> {
  const trimmed = query.trim();
  const zip = trimmed.match(/^(\d{5})(?:-\d{4})?$/);
  if (zip) {
    const hit = await localZip(zip[1]);
    return { results: hit ? [hit] : [], note: hit ? null : "No Census ZIP centroid for that code" };
  }
  let res: Response;
  try {
    res = await fetch(`/api/geocode?q=${encodeURIComponent(trimmed)}`);
  } catch {
    return { results: [], note: "Address lookup is offline" };
  }
  if (res.status === 429) return { results: [], note: "Address lookup is busy. Try again in a moment." };
  if (!res.ok) return { results: [], note: null };
  const data = await res.json() as { results?: AddressSuggestion[] };
  return { results: Array.isArray(data.results) ? data.results : [], note: null };
}
