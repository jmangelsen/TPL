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
 * Overpass endpoints, in try order. Each one is given a short timeout in the client.
 * openstreetmap.fr and maps.mail.ru answer with a current replica and allow browser CORS.
 * maps.vk.com is a last resort: it often accepts the connection and never writes a body.
 * overpass-api.de is omitted because it blocks many cloud addresses and then hangs.
 */
export const OVERPASS_ENDPOINTS = [
  'https://overpass.openstreetmap.fr/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://maps.vk.com/osm/tools/overpass/api/interpreter',
];
