/**
 * `properties.source` values written by server/live/fetchers.
 * Labels match src/lib/liveCatalog.ts. An unknown id is not given a made-up name.
 */
const LABELS: Record<string, string> = {
  odin: 'DOE ODIN outages',
  xcel_arcgis: 'Xcel Energy outages',
  pge_arcgis: 'PG&E outages',
  nws: 'NWS active alerts',
  nifc: 'NIFC fire perimeters',
  psps: 'PSPS areas',
  psps_pge: 'PG&E PSPS',
  psps_sce: 'SCE PSPS',
  psps_xcel: 'Xcel Energy PSPS',
  usdm: 'US Drought Monitor',
  tpl_stress: 'Balancing authority stress',
  eia930: 'EIA-930 demand',
};

export function sourceLabel(id: string | null | undefined): string {
  const key = (id || '').trim();
  if (!key) return '';
  return LABELS[key] || '';
}

/** A link only when the feature itself carries an http(s) source_url. */
export function sourceUrl(explicit?: string | null): string {
  return httpsUrl(explicit);
}

/** Keep only http(s) links so a feed cannot inject a javascript: URL. */
export function httpsUrl(value: string | null | undefined): string {
  if (!value) return '';
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return '';
    return url.toString();
  } catch {
    return '';
  }
}
