import { Router } from "express";
import { GeocodeCache } from "./cache.ts";
import { censusGeocode, isPlaceQuery, photonGeocode } from "./providers.ts";
import { limitGeocode } from "./rateLimit.ts";
import type { GeocodeResponse } from "./types.ts";
import { lookupZip, zipFromQuery } from "./zcta.ts";

const cache = new GeocodeCache(400, 6 * 60 * 60 * 1000);

const CENSUS_ATTR = "U.S. Census Bureau Geocoder (public domain)";
const ZIP_ATTR = "U.S. Census Bureau Gazetteer (public domain)";

async function resolve(query: string): Promise<GeocodeResponse> {
  const zip = zipFromQuery(query);
  if (zip) {
    const hit = await lookupZip(zip);
    return { results: hit ? [hit] : [], attribution: ZIP_ATTR };
  }
  try {
    const census = await censusGeocode(query);
    if (census.length) return { results: census, attribution: CENSUS_ATTR };
  } catch (error) {
    console.error("[geocode] census failed");
  }
  if (!isPlaceQuery(query)) return { results: [], attribution: CENSUS_ATTR };
  try {
    const photon = await photonGeocode(query);
    return {
      results: photon,
      attribution: photon[0]?.attribution || CENSUS_ATTR,
    };
  } catch (error) {
    console.error("[geocode] photon failed");
    return { results: [], attribution: CENSUS_ATTR };
  }
}

export function geocodeRouter() {
  const router = Router();
  router.get("/", limitGeocode, async (req, res) => {
    const query = String(req.query.q || "").trim().slice(0, 180);
    if (query.length < 2) {
      res.status(400).json({ error: "Query is too short", results: [] });
      return;
    }
    const key = query.toLowerCase();
    const cached = cache.get(key);
    if (cached) {
      res.setHeader("Cache-Control", "public, max-age=300");
      res.json(cached);
      return;
    }
    const payload = await resolve(query);
    cache.set(key, payload);
    res.setHeader("Cache-Control", "public, max-age=300");
    res.json(payload);
  });
  return router;
}
