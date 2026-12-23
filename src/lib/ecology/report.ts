import type { InspectedFeature } from '../../components/map/InfoCard';

export type EcologyKind = 'wetland' | 'waterway' | 'forest';

const NLCD: Record<number, string> = {
  11: 'Open Water',
  12: 'Perennial Ice/Snow',
  21: 'Developed, Open Space',
  22: 'Developed, Low Intensity',
  23: 'Developed, Medium Intensity',
  24: 'Developed, High Intensity',
  31: 'Barren Land (Rock/Sand/Clay)',
  32: 'Unconsolidated Shore',
  41: 'Deciduous Forest',
  42: 'Evergreen Forest',
  43: 'Mixed Forest',
  52: 'Shrub/Scrub',
  71: 'Grassland/Herbaceous',
  81: 'Pasture/Hay',
  82: 'Cultivated Crops',
  90: 'Woody Wetlands',
  95: 'Emergent Herbaceous Wetlands',
};

const NHD_TYPE: Record<number, string> = {
  334: 'Connector',
  336: 'Canal/Ditch',
  428: 'Pipeline',
  460: 'Stream/River',
  558: 'Artificial Path',
  566: 'Coastline',
};

const COWARDIN_SYSTEM: Record<string, string> = {
  P: 'Palustrine',
  L: 'Lacustrine',
  R: 'Riverine',
  E: 'Estuarine',
  M: 'Marine',
};

const COWARDIN_CLASS: Record<string, string> = {
  EM: 'emergent',
  SS: 'scrub-shrub',
  FO: 'forested',
  UB: 'unconsolidated bottom',
  AB: 'aquatic bed',
  US: 'unconsolidated shore',
  RB: 'rock bottom',
  RS: 'rocky shore',
  ML: 'moss-lichen',
  OW: 'open water',
};

export function nlcdLabel(code: number | null | undefined): string | null {
  if (code == null || !Number.isFinite(code)) return null;
  return NLCD[code] ?? null;
}

export function nhdTypeName(code: number | null | undefined): string | null {
  if (code == null || !Number.isFinite(code)) return null;
  return NHD_TYPE[code] ?? null;
}

/** Published Cowardin system and class letters. Unknown codes stay unpublished. */
export function cowardinClass(code: string | null | undefined): string | null {
  if (!code || code.length < 3) return null;
  const system = COWARDIN_SYSTEM[code[0].toUpperCase()];
  // PEM1A is system + class. R2UBG is system + subsystem digit + class.
  const body = code.slice(1);
  const letters = (/^\d/.test(body) ? body.slice(1, 3) : body.slice(0, 2)).toUpperCase();
  const klass = COWARDIN_CLASS[letters];
  if (!system || !klass) return null;
  return `${system} ${klass}`;
}

export function published(value: string | number | null | undefined): string {
  if (value == null) return 'unavailable';
  const text = String(value).trim();
  if (!text || text.toLowerCase() === 'null' || text.toLowerCase() === 'undefined') return 'unavailable';
  return text;
}

export function formatAcres(acres: number | null | undefined): string {
  if (acres == null || !Number.isFinite(acres)) return 'unavailable';
  return `${acres.toFixed(2)} acres`;
}

export function formatKm(lengthKm: number | null | undefined): string {
  if (lengthKm == null || !Number.isFinite(lengthKm)) return 'unavailable';
  return `${lengthKm.toFixed(2)} km`;
}

type FeatureLike = { layerId?: string; properties?: Record<string, unknown> | null };

function textProp(props: Record<string, unknown>, ...keys: string[]): string | null {
  for (const key of keys) {
    const value = props[key];
    if (value == null) continue;
    const text = String(value).trim();
    if (text && text.toLowerCase() !== 'null') return text;
  }
  return null;
}

export function classifyCover(layerId: string, properties: Record<string, unknown> | null | undefined): EcologyKind | null {
  const props = properties ?? {};
  const cls = textProp(props, 'class', 'waterway', 'natural', 'landuse', 'WETLAND_TYPE', 'wetland_type') ?? '';
  const id = layerId.toLowerCase();
  if (id === 'tpl-nwi' || /wetland|marsh|swamp|bog|fen/.test(cls)) return 'wetland';
  if (/waterway|river|stream|canal/.test(id) || /river|stream|canal|ditch|drain/.test(cls)) return 'waterway';
  if (/^(wood|forest)$/.test(cls) || cls === 'wood' || cls === 'forest') return 'forest';
  return null;
}

/** Top-most rendered feature that is a wetland, waterway, or forest. */
export function pickEcology(features: FeatureLike[]): { kind: EcologyKind; properties: Record<string, unknown> } | null {
  for (const feature of features) {
    const kind = classifyCover(feature.layerId ?? '', feature.properties);
    if (!kind) continue;
    return { kind, properties: feature.properties ?? {} };
  }
  return null;
}

export type NwiRecord = { type: string | null; code: string | null; acres: number | null };
export type NhdRecord = { name: string | null; ftype: number | null; lengthKm: number | null };
export type NlcdRecord = { code: number | null; label: string | null };

function attr(payload: unknown): Record<string, unknown> | null {
  if (!payload || typeof payload !== 'object') return null;
  const features = (payload as { features?: unknown[] }).features;
  const first = features?.[0];
  if (!first || typeof first !== 'object') return null;
  const row = first as { attributes?: Record<string, unknown>; properties?: Record<string, unknown> };
  return row.attributes ?? row.properties ?? null;
}

export function readNwi(payload: unknown): NwiRecord {
  const row = attr(payload);
  if (!row) return { type: null, code: null, acres: null };
  const acres = Number(row.ACRES ?? row.acres);
  const type = row.WETLAND_TYPE ?? row.wetland_type;
  const code = row.ATTRIBUTE ?? row.attribute;
  return {
    type: type == null ? null : String(type),
    code: code == null ? null : String(code),
    acres: Number.isFinite(acres) ? acres : null,
  };
}

export function readNhd(payload: unknown): NhdRecord {
  const row = attr(payload);
  if (!row) return { name: null, ftype: null, lengthKm: null };
  const ftype = Number(row.FTYPE ?? row.ftype ?? row.FType);
  const lengthKm = Number(row.LENGTHKM ?? row.lengthkm);
  const name = row.GNIS_NAME ?? row.gnis_name;
  return {
    name: name == null || String(name).trim() === '' ? null : String(name),
    ftype: Number.isFinite(ftype) ? ftype : null,
    lengthKm: Number.isFinite(lengthKm) ? lengthKm : null,
  };
}

const WET_COVER = new Set([11, 90, 95]);
const TREE_COVER = new Set([41, 42, 43]);

/**
 * A water or forest click can land on a developed 30 m pixel next to the
 * feature. Prefer a real water, wetland, or forest sample from the same
 * neighborhood over that developed class.
 */
export function preferCover(kind: EcologyKind, samples: NlcdRecord[]): NlcdRecord | null {
  const hits = samples.filter((sample) => sample.code != null && sample.label);
  if (!hits.length) return null;
  if (kind === 'waterway' || kind === 'wetland') {
    const wet = hits.find((sample) => WET_COVER.has(sample.code as number));
    if (wet) return wet;
  }
  if (kind === 'forest') {
    const trees = hits.find((sample) => TREE_COVER.has(sample.code as number));
    if (trees) return trees;
  }
  return hits[0];
}

export function readNlcd(payload: unknown): NlcdRecord {
  const row = attr(payload);
  if (!row) return { code: null, label: null };
  const named = Number(row.PALETTE_INDEX ?? row.palette_index ?? row.GRAY_INDEX ?? row.Value ?? row.value);
  const code = Number.isFinite(named) && nlcdLabel(named)
    ? named
    : Object.values(row).map((value) => Number(value)).find((value) => Number.isFinite(value) && nlcdLabel(value) != null);
  if (code == null || !Number.isFinite(code)) return { code: null, label: null };
  return { code, label: nlcdLabel(code) };
}

function sourcesOpen(input: {
  kind: EcologyKind;
  pending?: boolean;
  nhd?: NhdRecord | null;
  nwi?: NwiRecord | null;
  nlcd?: NlcdRecord | null;
}): boolean {
  if (input.pending) return true;
  const wantNhd = input.kind === 'waterway' || input.kind === 'wetland';
  const wantNwi = input.kind === 'wetland';
  if (wantNhd && !(input.nhd?.name || input.nhd?.ftype != null)) return true;
  if (wantNwi && !(input.nwi?.code || input.nwi?.type)) return true;
  if (input.nlcd?.code == null) return true;
  return false;
}

const ACCENT: Record<EcologyKind, string> = {
  wetland: '#3d9a8a',
  waterway: '#4aa0b8',
  forest: '#3d8a52',
};

const TITLE: Record<EcologyKind, string> = {
  wetland: 'Wetland',
  waterway: 'Waterway',
  forest: 'Forest',
};

export function ecologyCard(input: {
  kind: EcologyKind;
  lng: number;
  lat: number;
  screen?: { x: number; y: number };
  mappedName?: string | null;
  mappedClass?: string | null;
  mappedSource?: string | null;
  mappedDate?: string | null;
  nwi?: NwiRecord | null;
  nhd?: NhdRecord | null;
  nlcd?: NlcdRecord | null;
  /** True while the public service has not answered yet. A miss after that stays unavailable. */
  pending?: boolean;
}): InspectedFeature {
  const { kind } = input;
  const untilFetched = (ready: boolean, value: string): string => (ready ? value : input.pending ? 'Loading' : 'unavailable');
  const rows: InspectedFeature['rows'] = [];
  const name = kind === 'waterway'
    ? (input.nhd?.name || (input.pending ? null : input.mappedName) || input.nwi?.type || null)
    : (input.nwi?.type || input.nhd?.name || input.mappedName || null);
  if (kind === 'wetland') {
    rows.push(
      { label: 'Wetland type', value: published(input.nwi?.type ?? input.mappedClass) },
      { label: 'Cowardin code', value: published(input.nwi?.code) },
      { label: 'Cowardin class', value: published(cowardinClass(input.nwi?.code)) },
      { label: 'Area', value: formatAcres(input.nwi?.acres) },
      { label: 'Source', value: input.nwi ? 'USFWS National Wetlands Inventory' : published(input.mappedSource) },
      { label: 'NLCD class', value: untilFetched(input.nlcd?.code != null, published(input.nlcd?.label)) },
      { label: 'NLCD source', value: untilFetched(input.nlcd?.code != null, 'USGS NLCD 2021 Land Cover') },
      { label: 'NLCD date', value: untilFetched(input.nlcd?.code != null, '2021') },
    );
  } else if (kind === 'waterway') {
    rows.push(
      { label: 'Name', value: input.nhd?.name ? input.nhd.name : (input.pending ? 'Loading' : published(input.mappedName)) },
      { label: 'NHD type', value: untilFetched(input.nhd != null, published(input.nhd ? (nhdTypeName(input.nhd.ftype) ?? (input.nhd.ftype != null ? String(input.nhd.ftype) : null)) : null)) },
      { label: 'Length', value: untilFetched(input.nhd != null, formatKm(input.nhd?.lengthKm)) },
      { label: 'Mapped class', value: published(input.mappedClass) },
      { label: 'Source', value: (input.nhd?.name || input.nhd?.ftype != null) ? 'USGS National Hydrography Dataset' : (input.pending ? 'Loading' : published(input.mappedSource)) },
      { label: 'NLCD class', value: untilFetched(input.nlcd?.code != null, published(input.nlcd?.label)) },
      { label: 'NLCD source', value: untilFetched(input.nlcd?.code != null, 'USGS NLCD 2021 Land Cover') },
      { label: 'NLCD date', value: untilFetched(input.nlcd?.code != null, '2021') },
      { label: 'Wetland type', value: published(input.nwi?.type) },
      { label: 'Wetland area', value: formatAcres(input.nwi?.acres) },
      { label: 'Wetland source', value: input.nwi?.type ? 'USFWS National Wetlands Inventory' : 'unavailable' },
    );
  } else {
    rows.push(
      { label: 'Mapped cover', value: published(input.mappedClass ?? 'wood') },
      { label: 'Mapped source', value: published(input.mappedSource ?? 'OpenStreetMap') },
      { label: 'Mapped date', value: published(input.mappedDate) },
      { label: 'NLCD class', value: untilFetched(input.nlcd?.code != null, published(input.nlcd?.label)) },
      { label: 'NLCD code', value: untilFetched(input.nlcd?.code != null, published(input.nlcd?.code)) },
      { label: 'Source', value: untilFetched(input.nlcd?.code != null, 'USGS NLCD 2021 Land Cover') },
      { label: 'Source date', value: untilFetched(input.nlcd?.code != null, '2021') },
    );
  }
  const kept = rows.filter((row) => {
    const text = String(row.value ?? '').trim().toLowerCase();
    return text && text !== 'unavailable' && text !== 'unknown' && text !== 'null';
  });
  return {
    kind: 'ecology',
    id: `ecology:${kind}:${input.lng.toFixed(4)}:${input.lat.toFixed(4)}`,
    title: name || TITLE[kind],
    subtitle: TITLE[kind],
    accent: ACCENT[kind],
    metrics: [],
    lngLat: [input.lng, input.lat],
    screenPoint: input.screen,
    pinned: true,
    rows: kept,
    properties: {
      ecology: kind,
      mappedClass: input.mappedClass ?? null,
      mappedName: input.mappedName ?? null,
      mappedSource: input.mappedSource ?? null,
      needsRetry: sourcesOpen(input),
    },
  };
}

/** A generic creek or land click with only a class label is not a card. */
export function ecologyHasSubstance(card: InspectedFeature): boolean {
  const rows = card.rows ?? [];
  const mappedName = typeof card.properties?.mappedName === 'string' ? card.properties.mappedName.trim() : '';
  const named = Boolean((card.title && !/^(waterway|wetland|forest)$/i.test(card.title.trim())) || mappedName);
  const measured = rows.some((row) => /^(length|area|wetland type|wetland area|cowardin class|nhd type)$/i.test(row.label) && !/^(loading|unavailable)$/i.test(String(row.value ?? '').trim()));
  return named || measured;
}
