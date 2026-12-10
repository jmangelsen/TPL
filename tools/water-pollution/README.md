# Watershed pollution snapshot

Static HUC8 choropleth and ECHO violation points for the water map. The script pulls keyless public data and writes `public/data/water/pollution/`. Nothing here is a live feed.

```bash
npm run build:water-pollution
```

`--cache` reuses zip files already in `/tmp/tpl-water-build` and still rebuilds the outputs.

## What it writes

| File | Role |
|---|---|
| `huc8.geojson` | USGS WBD HUC8 polygons, generalized again, with short ATTAINS, ECHO, and WQP keys |
| `echo-violations.json.gz` | Gzipped rows, one per NPDES permit with an ECHO violation flag |
| `huc12.json` | Compact assessed/impaired record counts per HUC12, keyed by HUC8 |
| `manifest.json` | Vintages, licenses, byte sizes, counts, and the draft-index formula |

HUC12 polygons are not shipped: a national HUC12 geometry file is too large for this repo. The map is HUC8. The card lists child HUC12 codes.

The map does not request `huc8.geojson` or `echo-violations.json.gz` on page load. Each file is fetched the first time its toggle is turned on. `huc12.json` rides with the watershed toggle. The browser expands short keys and inflates the gzip before MapLibre sees the features.

Coordinates are stored at 3 decimal degrees for watersheds and 4 for outfalls, which is inside a 5-decimal-place cap and smaller than storing 5 places. Watershed rings get a second Douglas-Peucker pass at 0.02° after the WBD service's 0.01° generalization. `area_km2` and the unused `wqp_exceed` total are dropped. Empty strings and default zeros are omitted and filled back in by the decoder. ECHO status phrases are single-letter codes expanded back to the EPA text. Facility names, cities, permits, and both violation flags are kept. A GeoJSON feature wrapper around 39,262 named points does not fit under 3 MB, so the points are a gzipped row array instead.

Last run (10 Dec 2026), after packing:

| File | Bytes |
|---|---|
| `huc8.geojson` | 2,561,436 (2,456 watersheds; was 5,386,268) |
| `echo-violations.json.gz` | 1,117,545 (39,262 permits; the GeoJSON was 14,625,721) |
| `huc12.json` | 1,293,732 |
| `manifest.json` | about 6 KB |

2,041 HUC8s have an impairment share. 928 have all three draft-index components. 1,042 have screened samples.

## Sources and licenses

All four sources are US government works (public domain). Credit the agency. No API key is read or written.

| Source | URL | What we keep |
|---|---|---|
| EPA ATTAINS Assessment MapServer, layers 7 and 8 | `https://gispub.epa.gov/arcgis/rest/services/OW/ATTAINS_Assessment/MapServer` | HUC12 crosswalk (`isassessed`, `isimpaired`) and parameter groups with status `Cause` |
| EPA ECHO ICIS-NPDES outfalls | `https://echo.epa.gov/files/echodownloads/npdes_outfalls_layer.zip` | Permits with status Effective, Admin Continued, or Expired. A permit is a "current violation" when `CWP_CURRENT_VIOL` is Yes, `CWP_CURRENT_SNC_STATUS` is non-blank, or `CWA_CURRENT_STATUS` is Violation Identified or Significant/Category I Noncompliance |
| USGS Watershed Boundary Dataset, 8-digit HU | `https://hydro.nationalmap.gov/arcgis/rest/services/wbd/MapServer/4` | `huc8`, name, states. Geometry at `maxAllowableOffset=0.01` degree, then Douglas-Peucker at 0.02 degree, coordinates at 3 decimal places. Area is not stored |
| Water Quality Portal | `https://www.waterqualitydata.us/` | Nitrate and Escherichia coli results with activity start on or after 2023-12-10, joined to HUC8 through the station file. The narrow-result file has no sample medium, so wells, sewage facilities, and storm sewers are dropped by station type |

ATTAINS is read from the public GIS service, not `api.epa.gov`, so no `DEMO_KEY` or `EPA_API_KEY` is required. The service already stores one reporting cycle per organization.

## Metrics

- **Impairment share** = impaired assessment-unit records ÷ assessed records inside the HUC8. This is not the catchment-area percent from the ATTAINS HUC12 summary service. An assessment unit indexed to several HUC12s is counted in each. Watersheds with no assessed records stay "no data", not zero.
- **Impaired water count** on the card is the count of distinct assessment units flagged impaired.
- **Top causes** are EPA parameter groups. The count is distinct impaired assessment units. Causes overlap.
- **Violation facility share** = violating active permits ÷ active permits whose coordinates fall in the generalized HUC8. Terminated permits are dropped. The boundary is simplified to about 2 km, so a facility near the line can fall in the neighboring watershed.
- **Measured exceedance share** pools ambient-water samples:
  - Nitrate above 10 mg/L as N (EPA drinking-water MCL, 40 CFR 141.62). USGS codes 00620 and 71851 are converted from nitrate-as-NO3. Results with no parameter code are compared as published mg/L.
  - E. coli above 126 per 100 mL (EPA 2012 recreational geometric-mean value, EPA 820-F-12-058), applied to single samples as a screen.
  - The narrow-result download does not include sample medium. Wells, sewage facilities, and storm sewers are dropped by station type. Streams, lakes, reservoirs, estuaries, beaches, canals, and springs stay in. Non-actual result types are dropped.
  - Fewer than 5 screened samples and the share is left empty.
  - Phosphorus is not included. There is no single national numeric criterion to cite.
- **TPL draft index, weights pending review** = `0.5·impairment_share + 0.25·measured_exceedance_share + 0.25·violation_facility_share`. The index is omitted when any component is missing. The card always shows the three components and the formula.

## Refresh

Re-run `npm run build:water-pollution` and commit the files under `public/data/water/pollution/`. The build writes the packed `huc8.geojson` and `echo-violations.json.gz` itself. `npx tsx tools/water-pollution/repack.ts` only repacks a full GeoJSON already on disk and refuses to simplify a file that is already packed. There is no scheduler in this version. The map reads the static files when a toggle is turned on and labels the vintage from `manifest.json`.

## Honest limits

The layer does not say a watershed is safe, unsafe, legal, or illegal. ECHO flags are the agency's current-status fields on the extract date. ATTAINS cycles differ by state (the manifest lists the cycles in the extract). WQP is a retrieval of historical samples, not a sensor feed.
