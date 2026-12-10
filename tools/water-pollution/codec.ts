/**
 * On-disk encoding for the watershed snapshot.
 * HUC8 stays GeoJSON with short keys. ECHO is a positional row array, gzipped by pack.ts.
 * The map expands both before MapLibre sees them. Keep this file free of Node imports.
 */

/** Extra Douglas-Peucker pass, in degrees, after the WBD 0.01° request. About 2.2 km. */
export const HUC_SIMPLIFY_DEGREES = 0.02;
/** Watershed coordinates are stored at 3 decimal degrees (~110 m), inside a 5-decimal cap. */
export const HUC_COORD_PLACES = 3;
/** Outfall coordinates stay at 4 decimal degrees (~11 m), inside a 5-decimal cap. */
export const ECHO_COORD_PLACES = 4;

const HUC_LONG_TO_SHORT: Record<string, string> = {
  huc8: 'h',
  name: 'n',
  states: 'st',
  assessed_records: 'ar',
  impaired_records: 'ir',
  assessed_aus: 'aa',
  impaired_aus: 'ia',
  huc12_count: 'c12',
  huc12_impaired: 'i12',
  has_impairment: 'hp',
  impairment_share: 'is',
  cause_1: 'c1',
  cause_1_n: 'c1n',
  cause_2: 'c2',
  cause_2_n: 'c2n',
  cause_3: 'c3',
  cause_3_n: 'c3n',
  echo_facilities: 'ef',
  echo_violations: 'ev',
  has_viol_share: 'hv',
  violation_share: 'vs',
  wqp_samples: 'ws',
  wqp_nitrate_n: 'nn',
  wqp_nitrate_exceed: 'nx',
  wqp_ecoli_n: 'en',
  wqp_ecoli_exceed: 'ex',
  has_wqp: 'hw',
  wqp_share: 'wq',
  has_index: 'hx',
  draft_index: 'di',
};

const HUC_STRINGS = new Set(['huc8', 'name', 'states', 'cause_1', 'cause_2', 'cause_3']);
/** A real zero share must survive when its flag is 1. Other zeros are the default and are omitted. */
const HUC_SHARE: Record<string, string> = {
  impairment_share: 'has_impairment',
  violation_share: 'has_viol_share',
  wqp_share: 'has_wqp',
  draft_index: 'has_index',
};

export const ECHO_STATUS_CODE: Record<string, string> = {
  Effective: 'E',
  'Admin Continued': 'A',
  Expired: 'X',
};
export const ECHO_SNC_CODE: Record<string, string> = {
  '': '',
  'Failure to Report DMR - Not Received': 'D',
  'Effluent - Monthly Average Limit': 'M',
  'Compliance/Permit Schedule - Reporting': 'R',
  'Compliance/Permit Schedule - Violations': 'V',
  'Effluent - Non-monthly Average Limit': 'N',
};
export const ECHO_CWA_CODE: Record<string, string> = {
  'Violation Identified': 'V',
  'Significant/Category I Noncompliance': 'S',
};

const invert = (table: Record<string, string>) => {
  const out: Record<string, string> = {};
  for (const [label, code] of Object.entries(table)) out[code] = label;
  return out;
};
const STATUS_LABEL = invert(ECHO_STATUS_CODE);
const SNC_LABEL = invert(ECHO_SNC_CODE);
const CWA_LABEL = invert(ECHO_CWA_CODE);
const HUC_SHORT_TO_LONG = invert(HUC_LONG_TO_SHORT);

function codeOf(table: Record<string, string>, value: string, label: string): string {
  if (!Object.prototype.hasOwnProperty.call(table, value)) {
    throw new Error(`Unknown ${label} while packing ECHO: ${JSON.stringify(value)}`);
  }
  return table[value];
}

function roundTo(n: number, places: number): number {
  const f = 10 ** places;
  return Math.round(n * f) / f;
}

function perp(p: number[], a: number[], b: number[]): number {
  const [x, y] = p;
  const [x1, y1] = a;
  const [x2, y2] = b;
  const dx = x2 - x1;
  const dy = y2 - y1;
  if (dx === 0 && dy === 0) return Math.hypot(x - x1, y - y1);
  let t = ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy);
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  return Math.hypot(x - (x1 + t * dx), y - (y1 + t * dy));
}

/** Closed-ring Douglas-Peucker. Endpoints stay. */
function simplifyRing(ring: number[][], epsilon: number, places: number): number[][] | null {
  if (ring.length < 4) return null;
  const quant: number[][] = [];
  for (const [x, y] of ring) {
    const p = [roundTo(x, places), roundTo(y, places)];
    const prev = quant[quant.length - 1];
    if (!prev || prev[0] !== p[0] || prev[1] !== p[1]) quant.push(p);
  }
  if (quant.length < 4) return null;
  if (quant[0][0] !== quant[quant.length - 1][0] || quant[0][1] !== quant[quant.length - 1][1]) quant.push(quant[0]);
  const keep = new Array<boolean>(quant.length).fill(false);
  keep[0] = true;
  keep[quant.length - 1] = true;
  const stack: [number, number][] = [[0, quant.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop()!;
    if (e <= s + 1) continue;
    let max = 0;
    let idx = -1;
    for (let i = s + 1; i < e; i++) {
      const d = perp(quant[i], quant[s], quant[e]);
      if (d > max) { max = d; idx = i; }
    }
    if (max > epsilon && idx !== -1) {
      keep[idx] = true;
      stack.push([s, idx], [idx, e]);
    }
  }
  const out = quant.filter((_, i) => keep[i]);
  if (out.length < 4) return null;
  return out;
}

function simplifyGeometry(geometry: any): any {
  const ring = (r: number[][]) => simplifyRing(r, HUC_SIMPLIFY_DEGREES, HUC_COORD_PLACES) || simplifyRing(r, 0, HUC_COORD_PLACES);
  if (geometry?.type === 'Polygon') {
    const rings = (geometry.coordinates as number[][][]).map(ring).filter(Boolean);
    return rings.length ? { type: 'Polygon', coordinates: rings } : null;
  }
  if (geometry?.type === 'MultiPolygon') {
    const polys = [];
    for (const poly of geometry.coordinates as number[][][][]) {
      const rings = poly.map(ring).filter(Boolean);
      if (rings.length) polys.push(rings);
    }
    return polys.length ? { type: 'MultiPolygon', coordinates: polys } : null;
  }
  return null;
}

export function packHucProperties(props: Record<string, any>): Record<string, any> {
  const out: Record<string, any> = {};
  for (const [long, short] of Object.entries(HUC_LONG_TO_SHORT)) {
    const value = props[long];
    if (value == null || value === '') continue;
    const flag = HUC_SHARE[long];
    if (flag) {
      if (props[flag]) out[short] = value;
      continue;
    }
    if (value === 0) continue;
    out[short] = value;
  }
  return out;
}

export function expandHucProperties(packed: Record<string, any>): Record<string, any> {
  const out: Record<string, any> = {};
  for (const [short, long] of Object.entries(HUC_SHORT_TO_LONG)) {
    const value = packed[short];
    if (value == null || value === '') out[long] = HUC_STRINGS.has(long) ? '' : 0;
    else out[long] = value;
  }
  return out;
}

export function packHucCollection(features: any[]): { type: 'FeatureCollection'; features: any[] } {
  const packed = [];
  for (const feature of features) {
    const geometry = simplifyGeometry(feature.geometry);
    if (!geometry) throw new Error(`HUC8 ${feature.properties?.huc8 || feature.id} lost its geometry during packing`);
    packed.push({
      type: 'Feature',
      geometry,
      properties: packHucProperties(feature.properties || {}),
    });
  }
  return { type: 'FeatureCollection', features: packed };
}

export function expandHucCollection(fc: { features: any[] }): { type: 'FeatureCollection'; features: any[] } {
  return {
    type: 'FeatureCollection',
    features: (fc.features || []).map((feature) => ({
      type: 'Feature',
      id: feature.properties?.h,
      geometry: feature.geometry,
      properties: expandHucProperties(feature.properties || {}),
    })),
  };
}

/** Positional rows: lon, lat, permit, name, city, state, status, snc, cwa, huc8, huc name, current-violation Y/N. */
export function packEchoPayload(points: any[]): { v: 1; rows: any[][] } {
  const rows = points.map((feature) => {
    const p = feature.properties || {};
    const [lon, lat] = feature.geometry.coordinates;
    const flag = String(p.current_viol || '');
    if (flag !== 'Yes' && flag !== 'No') throw new Error(`Unknown current-violation flag: ${JSON.stringify(flag)}`);
    return [
      roundTo(Number(lon), ECHO_COORD_PLACES),
      roundTo(Number(lat), ECHO_COORD_PLACES),
      String(p.permit || ''),
      String(p.name || ''),
      String(p.city || ''),
      String(p.state || ''),
      codeOf(ECHO_STATUS_CODE, String(p.permit_status || ''), 'permit status'),
      codeOf(ECHO_SNC_CODE, String(p.snc || ''), 'SNC status'),
      codeOf(ECHO_CWA_CODE, String(p.cwa_status || ''), 'CWA status'),
      String(p.huc8 || ''),
      String(p.huc_name || ''),
      flag === 'Yes' ? 'Y' : 'N',
    ];
  });
  return { v: 1, rows };
}

export function expandEchoPayload(payload: { rows?: any[][] }): { type: 'FeatureCollection'; features: any[] } {
  const features = (payload.rows || []).map((row) => {
    const [lon, lat, permit, name, city, state, status, snc, cwa, huc8, hucName, flag] = row;
    return {
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [lon, lat] },
      properties: {
        permit: String(permit || ''),
        name: String(name || ''),
        city: String(city || ''),
        state: String(state || ''),
        permit_status: STATUS_LABEL[String(status)] || String(status || ''),
        current_viol: flag === 'N' ? 'No' : 'Yes',
        snc: SNC_LABEL[String(snc)] ?? '',
        cwa_status: CWA_LABEL[String(cwa)] || String(cwa || ''),
        huc8: String(huc8 || ''),
        huc_name: String(hucName || ''),
      },
    };
  });
  return { type: 'FeatureCollection', features };
}
