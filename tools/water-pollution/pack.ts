/**
 * Write the compact snapshot files the map fetches.
 * HUC8 is simplified GeoJSON. ECHO is a gzipped row array (the GeoJSON wrapper alone exceeds 3 MB).
 */
import fs from 'fs/promises';
import path from 'path';
import zlib from 'zlib';
import { expandEchoPayload, expandHucCollection, expandHucProperties, packEchoPayload, packHucCollection } from './codec.ts';

export const HUC_FILE = 'huc8.geojson';
export const ECHO_FILE = 'echo-violations.json.gz';
export const ECHO_LEGACY_FILE = 'echo-violations.geojson';

export function gzipJson(value: unknown): Buffer {
  return zlib.gzipSync(Buffer.from(JSON.stringify(value)), { level: 9 });
}

export async function gunzipJson(file: string): Promise<any> {
  const raw = await fs.readFile(file);
  return JSON.parse(zlib.gunzipSync(raw).toString('utf8'));
}

export async function writePacked(dir: string, hucFeatures: any[], echoPoints: any[]): Promise<{ hucBytes: number; echoBytes: number }> {
  const hucFc = packHucCollection(hucFeatures);
  const echoPayload = packEchoPayload(echoPoints);
  const hucPath = path.join(dir, HUC_FILE);
  const echoPath = path.join(dir, ECHO_FILE);
  const hucJson = JSON.stringify(hucFc);
  const echoGz = gzipJson(echoPayload);
  await fs.writeFile(hucPath, hucJson);
  await fs.writeFile(echoPath, echoGz);
  const legacy = path.join(dir, ECHO_LEGACY_FILE);
  await fs.rm(legacy, { force: true });

  const expanded = expandHucCollection(hucFc);
  const cherry = expanded.features.find((f) => f.properties.huc8 === '10190003');
  if (!cherry || cherry.properties.impaired_records <= 0) {
    throw new Error('Packed HUC8 dropped Middle South Platte-Cherry Creek impairment');
  }
  const echoBack = expandEchoPayload(echoPayload);
  if (echoBack.features.length !== echoPoints.length) {
    throw new Error(`Packed ECHO count ${echoBack.features.length} != ${echoPoints.length}`);
  }
  const sample = echoPoints[0]?.properties;
  const back = echoBack.features[0]?.properties;
  if (sample && (back.permit !== sample.permit || back.name !== sample.name || back.cwa_status !== sample.cwa_status || back.current_viol !== sample.current_viol)) {
    throw new Error('Packed ECHO row did not round-trip the first permit');
  }
  if (hucJson.length > 3_200_000) throw new Error(`huc8.geojson is ${hucJson.length} bytes, over the 3 MB aim`);
  if (echoGz.length > 3_200_000) throw new Error(`${ECHO_FILE} is ${echoGz.length} bytes, over the 3 MB aim`);
  return { hucBytes: hucJson.length, echoBytes: echoGz.length };
}

/** Repack the full GeoJSON already in public/data without re-downloading. */
export async function repackExisting(dir: string): Promise<void> {
  const hucPath = path.join(dir, HUC_FILE);
  const echoPath = path.join(dir, ECHO_LEGACY_FILE);
  const hucRaw = JSON.parse(await fs.readFile(hucPath, 'utf8'));
  const first = hucRaw.features?.[0]?.properties || {};
  if (first.h && !first.huc8) throw new Error('huc8.geojson is already packed. Refusing to simplify it again.');
  const echoRaw = JSON.parse(await fs.readFile(echoPath, 'utf8'));
  const beforeCherry = hucRaw.features.find((f: any) => f.properties.huc8 === '10190003');
  const { hucBytes, echoBytes } = await writePacked(dir, hucRaw.features, echoRaw.features);
  const packed = JSON.parse(await fs.readFile(hucPath, 'utf8'));
  const after = expandHucProperties(packed.features.find((f: any) => f.properties.h === '10190003').properties);
  if (after.impaired_records !== beforeCherry.properties.impaired_records || after.name !== beforeCherry.properties.name) {
    throw new Error('Cherry Creek attributes changed during repack');
  }
  const manifestPath = path.join(dir, 'manifest.json');
  const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
  manifest.bytes = {
    ...(manifest.bytes || {}),
    [HUC_FILE]: hucBytes,
    [ECHO_FILE]: echoBytes,
  };
  delete manifest.bytes[ECHO_LEGACY_FILE];
  manifest.packaging = {
    huc8: 'GeoJSON. Coordinates at 3 decimal degrees. Rings simplified with Douglas-Peucker at 0.02° on top of the WBD 0.01° request. Short property keys, expanded in the browser. area_km2 and wqp_exceed are not stored. Zeros and empty strings use the decoder default.',
    echo: 'gzip JSON, version 1 positional rows (lon, lat, permit, name, city, state, permit-status code, SNC code, CWA code, huc8, huc name). Every point in the file has an ECHO current-violation flag. The browser inflates the gzip and expands the codes. The previous GeoJSON feature wrapper did not fit under 3 MB once facility names were kept.',
  };
  const wbd = (manifest.sources || []).find((s: any) => s.id === 'wbd');
  if (wbd) {
    wbd.notes = 'Polygons requested at about 0.01 degree generalization (maxAllowableOffset=0.01, geometryPrecision=3), then Douglas-Peucker at 0.02 degree with coordinates kept at 3 decimal places. Not a survey boundary.';
  }
  const echo = (manifest.sources || []).find((s: any) => s.id === 'echo');
  if (echo) {
    echo.notes = 'One point per permit with status Effective, Admin Continued, or Expired and a current-violation flag, a non-blank significant-noncompliance status, or CWA status Violation Identified / Significant/Category I Noncompliance. Terminated permits are omitted. HUC8 is assigned by point-in-polygon on generalized WBD boundaries. The file is a gzipped row array so the download stays under 3 MB without dropping permit names or status text.';
  }
  await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2));
  const h12 = await fs.stat(path.join(dir, 'huc12.json'));
  console.log(JSON.stringify({ [HUC_FILE]: hucBytes, [ECHO_FILE]: echoBytes, 'huc12.json': h12.size, huc8: hucRaw.features.length, echo: echoRaw.features.length }));
}
