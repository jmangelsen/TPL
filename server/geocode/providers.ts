import type { GeocodeHit } from "./types.ts";

const UA = "TPL-Geocoder/1.0 (public infrastructure map; no API key)";

const CENSUS_ATTR = "U.S. Census Bureau Geocoder (public domain)";
const PHOTON_ATTR = "Photon (Komoot) · © OpenStreetMap contributors";

function titleCase(value: string) {
  return value.toLowerCase().replace(/\b([a-z])/g, (letter) => letter.toUpperCase());
}

/** Street addresses. Census one-line geocoder, public domain, no key. */
export async function censusGeocode(query: string): Promise<GeocodeHit[]> {
  const url = new URL("https://geocoding.geo.census.gov/geocoder/locations/onelineaddress");
  url.searchParams.set("address", query);
  url.searchParams.set("benchmark", "Public_AR_Current");
  url.searchParams.set("format", "json");
  const res = await fetch(url, {
    headers: { "User-Agent": UA, Accept: "application/json" },
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) return [];
  const data = await res.json() as {
    result?: { addressMatches?: { matchedAddress?: string; coordinates?: { x?: number; y?: number } }[] };
  };
  const matches = data.result?.addressMatches ?? [];
  const hits: GeocodeHit[] = [];
  for (let i = 0; i < matches.length && hits.length < 5; i++) {
    const match = matches[i];
    const lng = Number(match.coordinates?.x);
    const lat = Number(match.coordinates?.y);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
    const label = titleCase(match.matchedAddress || query);
    hits.push({
      type: "address",
      id: `census:${i}:${label}`,
      label,
      sublabel: "Street address",
      center: [lng, lat],
      source: "census",
      attribution: CENSUS_ATTR,
      zoom: 15,
    });
  }
  return hits;
}

function placeZoom(kind: string | undefined) {
  if (kind === "city" || kind === "state") return 11;
  if (kind === "town" || kind === "county") return 12;
  return 13;
}

/**
 * Place names only, and only after Census returns nothing.
 * The public Photon instance is for light use: callers cache and debounce.
 */
export async function photonGeocode(query: string): Promise<GeocodeHit[]> {
  const url = new URL("https://photon.komoot.io/api/");
  url.searchParams.set("q", query);
  url.searchParams.set("limit", "5");
  url.searchParams.set("lang", "en");
  url.searchParams.set("lat", "39.8");
  url.searchParams.set("lon", "-98.6");
  const res = await fetch(url, {
    headers: { "User-Agent": UA, Accept: "application/json" },
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) return [];
  const data = await res.json() as {
    features?: {
      properties?: { osm_id?: number; osm_key?: string; name?: string; city?: string; state?: string; country?: string; countrycode?: string; type?: string; osm_value?: string };
      geometry?: { coordinates?: number[] };
    }[];
  };
  const features = data.features ?? [];
  const places = features.filter((feature) => {
    const props = feature.properties || {};
    return props.osm_key === "place" || props.type === "city" || props.type === "state" || props.osm_value === "city" || props.osm_value === "town" || props.osm_value === "village" || props.osm_value === "county";
  });
  const chosen = places.length ? places : features;
  const hits: GeocodeHit[] = [];
  for (const feature of chosen) {
    if (hits.length >= 5) break;
    const props = feature.properties || {};
    if (props.countrycode && props.countrycode !== "US") continue;
    const coords = feature.geometry?.coordinates;
    if (!coords || coords.length < 2) continue;
    const lng = Number(coords[0]);
    const lat = Number(coords[1]);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
    const kind = props.osm_value || props.type || "place";
    const where = [props.city, props.state].filter(Boolean).join(", ");
    hits.push({
      type: "address",
      id: `photon:${props.osm_id ?? hits.length}:${props.name || query}`,
      label: props.name || query,
      sublabel: where ? `${where} · ${kind}` : kind,
      center: [lng, lat],
      source: "photon",
      attribution: PHOTON_ATTR,
      zoom: placeZoom(kind),
    });
  }
  return hits;
}

/** House-number queries stay on Census. Photon is the place-name fallback. */
export function isPlaceQuery(query: string) {
  return !/^\d/.test(query.trim());
}
