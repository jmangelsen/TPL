# Power tiles (HIFLD -> static vector tiles)
Rebuilds public/tiles/power/{z}/{x}/{y}.pbf (layers: transmission, substations, plants).
Sources: HIFLD transmission lines + substations, and EIA-860-based "Power Plants in the US" (all via public ArcGIS FeatureServers).
1. `npm init -y && npm i geojson-vt vt-pbf` in this folder
2. `python3 fetch.py` (lines_raw.geojson, subs_raw.geojson)  then `python3 plants.py` (plants_full.geojson)
3. `node --max-old-space-size=8000 build.mjs ../../public/tiles/power 9`
Filtering: lines < 69 kV or unknown voltage with no class dropped; per-zoom min voltage (z<=4: 345, z5-6: 230, z7: 138, z8: 115, z9: 69).

Search index (all plants, >=69 kV substations and lines), from the z9 tiles:
`node tools/power-tiles/search-index.mjs` → `public/data/search-index.json.gz`
Tuple layouts are documented in `src/lib/searchIndex.ts`. Run it from the repo root after `npm install` (`@mapbox/vector-tile` and `pbf`).
