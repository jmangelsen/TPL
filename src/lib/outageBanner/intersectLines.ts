import { VectorTile } from '@mapbox/vector-tile';
import booleanIntersects from '@turf/boolean-intersects';
import { PbfReader } from 'pbf';
import { bboxOverlap, boundsOf, lineBBox } from './geometry';
import { OUTAGE_BANNER_THRESHOLDS } from './thresholds';
import type { BannerEvent } from './types';

interface TileLine {
  objectId: number | null;
  voltage: number;
  owner: string;
  sub1: string;
  sub2: string;
  line: GeoJSON.LineString;
  box: [number, number, number, number];
}

const tileCache = new Map<string, TileLine[]>();
const MAX_CACHED_TILES = 80;
const MAX_TILES = 36;

function lonToTile(lon: number, zoom: number): number {
  return Math.floor(((lon + 180) / 360) * 2 ** zoom);
}

function latToTile(lat: number, zoom: number): number {
  const clamped = Math.min(85.05112878, Math.max(-85.05112878, lat));
  const rad = (clamped * Math.PI) / 180;
  return Math.floor(((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * 2 ** zoom);
}

function chooseZoom(box: [number, number, number, number]): number {
  let zoom = 9;
  const span = Math.max(box[2] - box[0], box[3] - box[1]);
  if (span >= 0.8) zoom = 8;
  if (span >= 2.5) zoom = 7;
  if (span >= 6) zoom = 6;
  if (span >= 12) zoom = 5;
  while (zoom > 4 && tileCount(box, zoom) > MAX_TILES) zoom -= 1;
  return zoom;
}

function tileCount(box: [number, number, number, number], zoom: number): number {
  const x0 = lonToTile(box[0], zoom);
  const x1 = lonToTile(box[2], zoom);
  const y0 = latToTile(box[3], zoom);
  const y1 = latToTile(box[1], zoom);
  return Math.max(0, x1 - x0 + 1) * Math.max(0, y1 - y0 + 1);
}

function tilesFor(box: [number, number, number, number], zoom: number): { z: number; x: number; y: number }[] {
  const x0 = lonToTile(box[0], zoom);
  const x1 = lonToTile(box[2], zoom);
  const y0 = latToTile(box[3], zoom);
  const y1 = latToTile(box[1], zoom);
  const tiles: { z: number; x: number; y: number }[] = [];
  for (let x = x0; x <= x1; x++) {
    for (let y = y0; y <= y1; y++) tiles.push({ z: zoom, x, y });
  }
  return tiles;
}

async function loadTile(z: number, x: number, y: number, signal?: AbortSignal): Promise<TileLine[]> {
  const key = `${z}/${x}/${y}`;
  const cached = tileCache.get(key);
  if (cached) return cached;
  let response: Response;
  try {
    response = await fetch(`/tiles/power/${z}/${x}/${y}.pbf`, { signal });
  } catch {
    return [];
  }
  if (!response.ok) {
    tileCache.set(key, []);
    return [];
  }
  const buffer = await response.arrayBuffer();
  let lines: TileLine[] = [];
  try {
    const tile = new VectorTile(new PbfReader(buffer));
    const layer = tile.layers.transmission;
    if (layer) {
      for (let i = 0; i < layer.length; i++) {
        const feature = layer.feature(i);
        const geo = feature.toGeoJSON(x, y, z);
        if (geo.geometry.type !== 'LineString' && geo.geometry.type !== 'MultiLineString') continue;
        const parts: GeoJSON.LineString[] = geo.geometry.type === 'LineString'
          ? [geo.geometry]
          : geo.geometry.coordinates.map((coordinates) => ({ type: 'LineString', coordinates }));
        const voltage = Number(feature.properties.VOLTAGE);
        const objectId = Number(feature.properties.OBJECTID);
        const owner = String(feature.properties.OWNER || '');
        const sub1 = String(feature.properties.SUB_1 || '');
        const sub2 = String(feature.properties.SUB_2 || '');
        for (const line of parts) {
          const box = lineBBox(line);
          if (!box) continue;
          lines.push({
            objectId: Number.isFinite(objectId) ? objectId : null,
            voltage: Number.isFinite(voltage) ? voltage : 0,
            owner,
            sub1,
            sub2,
            line,
            box,
          });
        }
      }
    }
  } catch {
    lines = [];
  }
  if (tileCache.size > MAX_CACHED_TILES) {
    const oldest = tileCache.keys().next().value;
    if (oldest) tileCache.delete(oldest);
  }
  tileCache.set(key, lines);
  return lines;
}

function areaBox(areas: GeoJSON.Polygon[]): [number, number, number, number] | null {
  const fit = boundsOf(areas);
  if (!fit) return null;
  const [[minX, minY], [maxX, maxY]] = fit;
  return [minX, minY, maxX, maxY];
}

async function linesInAreas(areas: GeoJSON.Polygon[], signal?: AbortSignal): Promise<TileLine[]> {
  const box = areaBox(areas);
  if (!box) return [];
  const zoom = chooseZoom(box);
  const tiles = tilesFor(box, zoom);
  const lines: TileLine[] = [];
  const seen = new Set<string>();
  for (const tile of tiles) {
    if (signal?.aborted) return lines;
    const batch = await loadTile(tile.z, tile.x, tile.y, signal);
    for (const line of batch) {
      if (!bboxOverlap(line.box, box)) continue;
      const key = line.objectId != null ? `id:${line.objectId}` : `xy:${line.box.join(',')}`;
      if (seen.has(key)) continue;
      seen.add(key);
      lines.push(line);
    }
  }
  return lines;
}

function hitsArea(line: GeoJSON.LineString, areas: GeoJSON.Polygon[]): boolean {
  for (const area of areas) {
    try {
      if (booleanIntersects(line, area)) return true;
    } catch {
      /* a bad ring should not blank the rest of the event */
    }
  }
  return false;
}

export interface HighlightFeatureProps {
  outageKind: 'affected' | 'reported';
  label: string;
  objectId: number | null;
  voltage: number;
  owner: string;
  eventTitles: string;
  sourceLabel: string;
  sourceUrl: string;
  asOfLabel: string;
  stale: string;
  honesty: string;
}

/**
 * Transmission lines that cross an active event's polygon, plus any line the
 * source itself named. Computed only for the events passed in.
 */
export async function highlightLinesForEvents(
  events: BannerEvent[],
  signal?: AbortSignal,
): Promise<GeoJSON.FeatureCollection<GeoJSON.LineString, HighlightFeatureProps>> {
  const features: GeoJSON.Feature<GeoJSON.LineString, HighlightFeatureProps>[] = [];
  const claimed = new Set<string>();

  for (const event of events) {
    if (signal?.aborted) break;
    const reportedIds = new Set(event.reportedObjectIds);
    if (event.areas.length) {
      const candidates = await linesInAreas(event.areas, signal);
      for (const line of candidates) {
        const reported = line.objectId != null && reportedIds.has(line.objectId);
        if (!reported && !hitsArea(line.line, event.areas)) continue;
        const key = line.objectId != null ? `id:${line.objectId}` : `line:${event.id}:${features.length}`;
        if (claimed.has(key)) {
          if (reported) upgradeToReported(features, key);
          continue;
        }
        claimed.add(key);
        const feature = lineFeature(line.line, line, event, reported ? 'reported' : 'affected');
        feature.id = key;
        features.push(feature);
      }
    }
    event.reportedLines.forEach((line, index) => {
      const key = `reported:${event.id}:${index}`;
      if (claimed.has(key)) return;
      claimed.add(key);
      const feature = lineFeature(line, {
        objectId: null,
        voltage: 0,
        owner: '',
        sub1: '',
        sub2: '',
        line,
        box: lineBBox(line) || [0, 0, 0, 0],
      }, event, 'reported');
      feature.id = key;
      features.push(feature);
    });
  }

  return { type: 'FeatureCollection', features };
}

function upgradeToReported(
  features: GeoJSON.Feature<GeoJSON.LineString, HighlightFeatureProps>[],
  id: string,
) {
  const feature = features.find((item) => item.id === id);
  if (!feature || feature.properties.outageKind === 'reported') return;
  feature.properties = {
    ...feature.properties,
    outageKind: 'reported',
    label: 'Reported out',
    honesty: 'The source names this line or facility.',
  };
}

function lineFeature(
  line: GeoJSON.LineString,
  meta: TileLine,
  event: BannerEvent,
  kind: 'affected' | 'reported',
): GeoJSON.Feature<GeoJSON.LineString, HighlightFeatureProps> {
  const reported = kind === 'reported';
  return {
    type: 'Feature',
    geometry: line,
    properties: {
      outageKind: kind,
      label: reported ? 'Reported out' : 'In affected area',
      objectId: meta.objectId,
      voltage: meta.voltage,
      owner: meta.owner,
      eventTitles: event.title,
      sourceLabel: event.sourceLabel,
      sourceUrl: event.sourceUrl,
      asOfLabel: event.asOfLabel,
      stale: event.stale ? 'yes' : 'no',
      honesty: reported
        ? 'The source names this line or facility.'
        : 'Public outage feeds count customers by area. This feed does not name this line.',
    },
  };
}

/** True when a polygon meets a transmission line at or above the NWS kV cutoff. */
export async function eventTouchesHighVoltage(event: BannerEvent, signal?: AbortSignal): Promise<boolean> {
  if (!event.areas.length) return false;
  const minKv = OUTAGE_BANNER_THRESHOLDS.nwsHighVoltageKv;
  const candidates = await linesInAreas(event.areas, signal);
  for (const line of candidates) {
    if (line.voltage < minKv) continue;
    if (hitsArea(line.line, event.areas)) return true;
  }
  return false;
}
