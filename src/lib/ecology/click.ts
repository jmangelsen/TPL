import type { InspectedFeature } from '../../components/map/InfoCard';
import { wetlandAt } from './overlay';
import { classifyCover, ecologyCard, ecologyHasSubstance, pickEcology, type EcologyKind } from './report';

type DeckHit = {
  layer?: { id?: string };
  object?: {
    ecology?: string;
    name?: string | null;
    source?: string;
    sourceDate?: string | null;
  };
};

type DeckLike = {
  pickObject?: (opts: { x: number; y: number; radius?: number }) => DeckHit | null;
  pickObjects?: (opts: { x: number; y: number; radius?: number }) => DeckHit[];
} | null;

type QueryMap = {
  getLayer: (id: string) => unknown;
  queryRenderedFeatures: (
    geometry: [number, number] | [[number, number], [number, number]],
    opts: { layers: string[] },
  ) => { layer?: { id?: string }; properties?: Record<string, unknown> | null }[];
  querySourceFeatures?: (
    sourceId: string,
    params: { sourceLayer: string },
  ) => { geometry?: { type?: string; coordinates?: unknown }; properties?: Record<string, unknown> | null }[];
};

const LAYERS = ['tpl-nwi', 'tpl-landcover', 'tpl-landuse', 'waterway', 'water-rivers', 'water-rivers-hit'];

export function inspectEcology(
  map: QueryMap,
  deck: DeckLike,
  x: number,
  y: number,
  lng: number,
  lat: number,
): InspectedFeature | null {
  const card = inspectEcologyHit(map, deck, x, y, lng, lat);
  return card && ecologyHasSubstance(card) ? card : null;
}

function inspectEcologyHit(
  map: QueryMap,
  deck: DeckLike,
  x: number,
  y: number,
  lng: number,
  lat: number,
): InspectedFeature | null {
  const ids = LAYERS.filter((id) => map.getLayer(id));
  const around = collect(map, ids, x, y, 8);
  const held = wetlandAt(map, lng, lat);
  const wetlandHit = around.find((hit) => hit.layerId === 'tpl-nwi')
    ?? around.find((hit) => hit.kind === 'wetland')
    ?? (held ? { kind: 'wetland' as const, layerId: 'tpl-nwi', properties: held } : undefined);
  // A click on the creek itself identifies the waterway. A wetland under the
  // pointer wins over a creek that is only nearby.
  const onCreek = collect(map, ids, x, y, 5).find((hit) => hit.kind === 'waterway');
  const deckWay = waterwayPick(deck, x, y);
  if (onCreek) return cardFromFeature(onCreek.kind, onCreek.properties, lng, lat, x, y);
  if (wetlandHit) return cardFromFeature(wetlandHit.kind, wetlandHit.properties, lng, lat, x, y);
  const line = collect(map, ids, x, y, 16).find((hit) => hit.kind === 'waterway');
  if (line) return cardFromFeature(line.kind, line.properties, lng, lat, x, y);
  if (deckWay) {
    const kind = deckWay.object?.ecology === 'wetland' ? 'wetland' : 'waterway';
    return ecologyCard({
      kind,
      lng,
      lat,
      screen: { x, y },
      mappedName: deckWay.object?.name ?? null,
      mappedClass: kind,
      mappedSource: deckWay.object?.source ?? 'OpenStreetMap',
      mappedDate: deckWay.object?.sourceDate ?? null,
      pending: true,
    });
  }
  const forest = around.find((hit) => hit.kind === 'forest');
  const chosen = forest;
  if (chosen) return cardFromFeature(chosen.kind, chosen.properties, lng, lat, x, y);
  const deckHit = deck?.pickObject?.({ x, y, radius: 16 });
  const object = deckHit?.object;
  const deckKind = object?.ecology;
  if (deckKind === 'wetland' || deckKind === 'waterway' || deckKind === 'forest') {
    return ecologyCard({
      kind: deckKind,
      lng,
      lat,
      screen: { x, y },
      mappedName: object?.name ?? null,
      mappedClass: deckKind,
      mappedSource: object?.source ?? 'OpenStreetMap',
      mappedDate: object?.sourceDate ?? null,
      pending: true,
    });
  }
  const hit = pickEcology(collect(map, ids, x, y, 12));
  if (hit) return cardFromFeature(hit.kind, hit.properties, lng, lat, x, y);
  const geographic = coverAt(map, lng, lat);
  if (!geographic) return null;
  return cardFromFeature(geographic.kind, geographic.properties, lng, lat, x, y);
}

const WATERWAY_M = 96;

function coverAt(map: QueryMap, lng: number, lat: number): { kind: EcologyKind; properties: Record<string, unknown> } | null {
  if (!map.querySourceFeatures) return null;
  try {
    const lines = map.querySourceFeatures('openmaptiles', { sourceLayer: 'waterway' });
    let best = Infinity;
    let waterway: Record<string, unknown> | null = null;
    for (const feature of lines) {
      const distance = lineDistanceM(feature.geometry, lng, lat);
      if (distance == null || distance > WATERWAY_M || distance >= best) continue;
      best = distance;
      waterway = feature.properties ?? {};
    }
    const covers = [
      ...map.querySourceFeatures('openmaptiles', { sourceLayer: 'landcover' }),
      ...map.querySourceFeatures('openmaptiles', { sourceLayer: 'landuse' }),
    ];
    for (const feature of covers) {
      if (!polygonHolds(feature.geometry, lng, lat)) continue;
      const kind = classifyCover('tpl-landcover', feature.properties);
      if (kind === 'wetland' || kind === 'forest') return { kind, properties: feature.properties ?? {} };
    }
    if (waterway) return { kind: 'waterway', properties: waterway };
  } catch {
    return null;
  }
  return null;
}

function lineDistanceM(geometry: { type?: string; coordinates?: unknown } | undefined, lng: number, lat: number): number | null {
  if (!geometry || !Array.isArray(geometry.coordinates)) return null;
  const lines = geometry.type === 'MultiLineString'
    ? geometry.coordinates as number[][][]
    : geometry.type === 'LineString' ? [geometry.coordinates as number[][]] : [];
  let best = Infinity;
  for (const line of lines) {
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1];
      const b = line[i];
      if (!a || !b) continue;
      best = Math.min(best, segmentDistanceM(lng, lat, a[0], a[1], b[0], b[1]));
    }
  }
  return Number.isFinite(best) ? best : null;
}

function segmentDistanceM(lng: number, lat: number, ax: number, ay: number, bx: number, by: number): number {
  const lat0 = (lat * Math.PI) / 180;
  const mx = (value: number) => value * 111320 * Math.cos(lat0);
  const my = (value: number) => value * 110540;
  const px = mx(lng);
  const py = my(lat);
  const axm = mx(ax);
  const aym = my(ay);
  const dx = mx(bx) - axm;
  const dy = my(by) - aym;
  const len2 = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((px - axm) * dx + (py - aym) * dy) / len2));
  return Math.hypot(px - (axm + t * dx), py - (aym + t * dy));
}

function polygonHolds(geometry: { type?: string; coordinates?: unknown } | undefined, lng: number, lat: number): boolean {
  if (!geometry || !Array.isArray(geometry.coordinates)) return false;
  if (geometry.type === 'Polygon') return ringHolds(geometry.coordinates[0] as number[][], lng, lat);
  if (geometry.type === 'MultiPolygon') {
    return (geometry.coordinates as number[][][][]).some((polygon) => ringHolds(polygon[0], lng, lat));
  }
  return false;
}

function ringHolds(ring: number[][] | undefined, lng: number, lat: number): boolean {
  if (!ring) return false;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i]?.[0];
    const yi = ring[i]?.[1];
    const xj = ring[j]?.[0];
    const yj = ring[j]?.[1];
    if (xi == null || yi == null || xj == null || yj == null) continue;
    if ((yi > lat) !== (yj > lat) && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function waterwayPick(deck: DeckLike, x: number, y: number): DeckHit | null {
  let hits: DeckHit[] = [];
  try {
    hits = deck?.pickObjects?.({ x, y, radius: 16 }) ?? [];
  } catch {
    hits = [];
  }
  const line = hits.find((hit) => {
    const id = hit.layer?.id ?? '';
    const ecology = hit.object?.ecology;
    if (ecology === 'waterway' || ecology === 'wetland') return true;
    return /waterway|riparian|wetland/i.test(id);
  });
  return line ?? null;
}

function collect(map: QueryMap, ids: string[], x: number, y: number, pad: number) {
  if (!ids.length) return [];
  const box: [[number, number], [number, number]] = [[x - pad, y - pad], [x + pad, y + pad]];
  return map.queryRenderedFeatures(box, { layers: ids }).flatMap((feature) => {
    const layerId = feature.layer?.id ?? '';
    const properties = feature.properties ?? {};
    const kind = classifyCover(layerId, properties);
    return kind ? [{ kind, layerId, properties }] : [];
  });
}

function cardFromFeature(
  kind: EcologyKind,
  props: Record<string, unknown>,
  lng: number,
  lat: number,
  x: number,
  y: number,
): InspectedFeature {
  const name = stringProp(props, 'name', 'GNIS_NAME', 'gnis_name', 'WETLAND_TYPE');
  const cls = stringProp(props, 'class', 'waterway', 'WETLAND_TYPE') ?? kind;
  const acres = Number(props.ACRES ?? props.acres);
  const fromNwi = Boolean(props.WETLAND_TYPE || props.ATTRIBUTE);
  return ecologyCard({
    kind,
    lng,
    lat,
    screen: { x, y },
    mappedName: name,
    mappedClass: cls,
    mappedSource: fromNwi ? 'USFWS National Wetlands Inventory' : 'OpenStreetMap',
    mappedDate: null,
    nwi: fromNwi ? {
      type: props.WETLAND_TYPE ? String(props.WETLAND_TYPE) : null,
      code: props.ATTRIBUTE ? String(props.ATTRIBUTE) : null,
      acres: Number.isFinite(acres) ? acres : null,
    } : null,
    pending: true,
  });
}

function stringProp(props: Record<string, unknown>, ...keys: string[]): string | null {
  for (const key of keys) {
    const value = props[key];
    if (value == null) continue;
    const text = String(value).trim();
    if (text) return text;
  }
  return null;
}
