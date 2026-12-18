import type { InspectedFeature } from '../../components/map/InfoCard';
import { wetlandAt } from './overlay';
import { classifyCover, ecologyCard, pickEcology, type EcologyKind } from './report';

type DeckLike = {
  pickObject?: (opts: { x: number; y: number; radius?: number }) => {
    layer?: { id?: string };
    object?: {
      ecology?: string;
      name?: string | null;
      source?: string;
      sourceDate?: string | null;
    };
  } | null;
} | null;

type QueryMap = {
  getLayer: (id: string) => unknown;
  queryRenderedFeatures: (
    geometry: [number, number] | [[number, number], [number, number]],
    opts: { layers: string[] },
  ) => { layer?: { id?: string }; properties?: Record<string, unknown> | null }[];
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
  const ids = LAYERS.filter((id) => map.getLayer(id));
  const around = collect(map, ids, x, y, 8);
  // The creek line wins only when the click is on the line. The wetland polygon wins everywhere else it covers.
  const line = collect(map, ids, x, y, 2).find((hit) => hit.kind === 'waterway');
  const held = wetlandAt(map, lng, lat);
  const wetland = around.find((hit) => hit.layerId === 'tpl-nwi')
    ?? around.find((hit) => hit.kind === 'wetland')
    ?? (held ? { kind: 'wetland' as const, layerId: 'tpl-nwi', properties: held } : undefined);
  const forest = around.find((hit) => hit.kind === 'forest');
  const chosen = line ?? wetland ?? forest;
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
  if (!hit) return null;
  return cardFromFeature(hit.kind, hit.properties, lng, lat, x, y);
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
