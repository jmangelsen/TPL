/** Public dataset credits. Dates come from each response, not from constants. */

export const OSM_SOURCE = 'OpenStreetMap';
export const OSM_HREF = 'https://www.openstreetmap.org/copyright';

export const USWTDB_SOURCE = 'USGS U.S. Wind Turbine Database (USWTDB)';
export const USWTDB_HREF = 'https://energy.usgs.gov/uswtdb/';
export const USWTDB_LAYER = 'https://energy.usgs.gov/arcgis/rest/services/Hosted/uswtdbDyn/FeatureServer/0';

export const USPVDB_SOURCE = 'USGS U.S. Large-Scale Solar Photovoltaic Database (USPVDB)';
export const USPVDB_HREF = 'https://energy.usgs.gov/uspvdb/';
export const USPVDB_LAYER = 'https://energy.usgs.gov/arcgis/rest/services/Hosted/uspvdbDyn/FeatureServer/0';

export const EIA_SOURCE = 'EIA-860M';
export const EIA_HREF = 'https://www.eia.gov/electricity/data/eia860m/';

/**
 * Overpass endpoints, in try order.
 * maps.vk.com allows use in projects. The FOSSGIS instance (overpass-api.de)
 * discourages app traffic and blocks many cloud addresses, so it is the fallback.
 */
export const OVERPASS_ENDPOINTS = [
  'https://maps.vk.com/osm/tools/overpass/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass-api.de/api/interpreter',
];
