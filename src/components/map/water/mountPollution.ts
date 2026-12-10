import type { Map as MlMap, MapGeoJSONFeature } from 'maplibre-gl';
import { expandEchoPayload, expandHucCollection } from '../../../../tools/water-pollution/codec.ts';
import { buildDischargerCard, buildWatershedCard } from './pollutionCard';
import {
  ECHO_LAYER_ID, ECHO_POINT_COLOR, ECHO_SOURCE, HUC_FILL_ID, HUC_LINE_ID, HUC_SOURCE, shareFillColor,
} from './pollutionStyle';
import type { InspectedFeature } from '../InfoCard';

export interface PollutionVisibility {
  watersheds: boolean;
  violations: boolean;
  draftIndex: boolean;
}

export type LayerLoad = 'idle' | 'loading' | 'ready' | 'error';

export interface PollutionLoadStatus {
  watersheds: LayerLoad;
  violations: LayerLoad;
}

export interface WatershedPollutionHandle {
  setVisibility: (v: PollutionVisibility) => void;
  cardFor: (feature: MapGeoJSONFeature, lngLat: [number, number], screen: { x: number; y: number }) => InspectedFeature;
}

const DATA = '/data/water/pollution';

async function fetchJson(url: string): Promise<any> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} HTTP ${res.status}`);
  if (!url.endsWith('.gz')) return res.json();
  if (!res.body || typeof DecompressionStream === 'undefined') {
    throw new Error('This browser cannot decode the gzip watershed snapshot');
  }
  const inflated = res.body.pipeThrough(new DecompressionStream('gzip'));
  const text = await new Response(inflated).text();
  return JSON.parse(text);
}

/**
 * Registers the watershed layers without fetching them.
 * huc8.geojson loads the first time watersheds are turned on.
 * echo-violations.json.gz loads the first time violations are turned on.
 */
export function mountWatershedPollution(
  map: MlMap,
  onStatus?: (status: PollutionLoadStatus) => void,
): WatershedPollutionHandle {
  const status: PollutionLoadStatus = { watersheds: 'idle', violations: 'idle' };
  const emit = () => onStatus?.({ ...status });
  let desired: PollutionVisibility = { watersheds: false, violations: false, draftIndex: false };

  const hucById = new Map<string, any>();
  const dischargers = new Map<string, any[]>();
  let huc12: Record<string, [string, number, number][]> = {};
  let generatedAt: string | undefined;
  let echoReady = false;
  let metaTask: Promise<void> | null = null;
  let hucTask: Promise<void> | null = null;
  let echoTask: Promise<void> | null = null;

  const ensureMeta = () => {
    if (!metaTask) {
      metaTask = fetchJson(`${DATA}/manifest.json`).then((manifest) => {
        generatedAt = typeof manifest?.generated_at === 'string' ? manifest.generated_at.slice(0, 10) : undefined;
      }).catch(() => { metaTask = null; });
    }
    return metaTask;
  };

  const paintFor = (draftIndex: boolean) => {
    if (!map.getLayer(HUC_FILL_ID)) return;
    map.setPaintProperty(
      HUC_FILL_ID,
      'fill-color',
      draftIndex ? shareFillColor('has_index', 'draft_index') : shareFillColor('has_impairment', 'impairment_share'),
    );
  };

  const apply = () => {
    if (!map.getStyle()) return;
    const watershed = desired.watersheds ? 'visible' : 'none';
    const points = desired.violations ? 'visible' : 'none';
    if (map.getLayer(HUC_FILL_ID)) map.setLayoutProperty(HUC_FILL_ID, 'visibility', watershed);
    if (map.getLayer(HUC_LINE_ID)) map.setLayoutProperty(HUC_LINE_ID, 'visibility', watershed);
    if (map.getLayer(ECHO_LAYER_ID)) map.setLayoutProperty(ECHO_LAYER_ID, 'visibility', points);
    paintFor(desired.draftIndex);
  };

  const pointer = () => { map.getCanvas().style.cursor = 'pointer'; };
  const clear = () => { map.getCanvas().style.cursor = ''; };

  const ensureHuc = () => {
    if (hucTask) return hucTask;
    status.watersheds = 'loading';
    emit();
    hucTask = (async () => {
      const [hucRaw, huc12Raw] = await Promise.all([
        fetchJson(`${DATA}/huc8.geojson`),
        fetchJson(`${DATA}/huc12.json`).catch(() => ({})),
        ensureMeta(),
      ]);
      const hucFc = expandHucCollection(hucRaw);
      huc12 = huc12Raw && typeof huc12Raw === 'object' ? huc12Raw : {};
      hucById.clear();
      for (const f of hucFc.features) hucById.set(String(f.properties?.huc8 || ''), f.properties);
      const before = map.getLayer('water-lakes-fill') ? 'water-lakes-fill' : undefined;
      if (!map.getSource(HUC_SOURCE)) {
        map.addSource(HUC_SOURCE, { type: 'geojson', data: hucFc as any });
        map.addLayer({
          id: HUC_FILL_ID,
          type: 'fill',
          source: HUC_SOURCE,
          layout: { visibility: 'none' },
          paint: {
            'fill-color': shareFillColor('has_impairment', 'impairment_share'),
            'fill-opacity': 0.78,
          },
        }, before);
        map.addLayer({
          id: HUC_LINE_ID,
          type: 'line',
          source: HUC_SOURCE,
          layout: { visibility: 'none' },
          paint: {
            'line-color': '#07161a',
            'line-width': 0.6,
            'line-opacity': 0.85,
          },
        }, before);
        map.on('mousemove', HUC_FILL_ID, pointer);
        map.on('mouseleave', HUC_FILL_ID, clear);
      }
      status.watersheds = 'ready';
      emit();
    })().catch((err) => {
      hucTask = null;
      status.watersheds = 'error';
      emit();
      console.warn('watershed polygons failed to load', err);
    });
    return hucTask;
  };

  const ensureEcho = () => {
    if (echoTask) return echoTask;
    status.violations = 'loading';
    emit();
    echoTask = (async () => {
      const payload = await fetchJson(`${DATA}/echo-violations.json.gz`);
      await ensureMeta();
      const echoFc = expandEchoPayload(payload);
      dischargers.clear();
      for (const f of echoFc.features) {
        const huc = String(f.properties?.huc8 || '');
        if (!huc) continue;
        const list = dischargers.get(huc);
        if (list) list.push(f.properties);
        else dischargers.set(huc, [f.properties]);
      }
      for (const list of dischargers.values()) {
        list.sort((a, b) => Number(!!b.snc) - Number(!!a.snc) || String(a.name).localeCompare(String(b.name)));
      }
      if (!map.getSource(ECHO_SOURCE)) {
        map.addSource(ECHO_SOURCE, { type: 'geojson', data: echoFc as any });
        map.addLayer({
          id: ECHO_LAYER_ID,
          type: 'circle',
          source: ECHO_SOURCE,
          layout: { visibility: 'none' },
          paint: {
            'circle-radius': ['interpolate', ['linear'], ['zoom'], 3, 1.15, 5.5, 2.4, 8, 5, 11, 7],
            'circle-color': ECHO_POINT_COLOR,
            'circle-opacity': ['interpolate', ['linear'], ['zoom'], 3, 0.55, 6, 0.88],
            'circle-stroke-color': '#1a1206',
            'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 3, 0, 6.5, 0.7],
          },
        });
        map.on('mousemove', ECHO_LAYER_ID, pointer);
        map.on('mouseleave', ECHO_LAYER_ID, clear);
      }
      echoReady = true;
      status.violations = 'ready';
      emit();
    })().catch((err) => {
      echoTask = null;
      status.violations = 'error';
      emit();
      console.warn('ECHO violations failed to load', err);
    });
    return echoTask;
  };

  const setVisibility = (v: PollutionVisibility) => {
    desired = v;
    if (v.watersheds) void ensureHuc().then(apply);
    if (v.violations) void ensureEcho().then(apply);
    apply();
  };

  const cardFor = (feature: MapGeoJSONFeature, lngLat: [number, number], screen: { x: number; y: number }): InspectedFeature => {
    const base = { lngLat, screenPoint: screen, pinned: true as const };
    if (feature.layer?.id === ECHO_LAYER_ID) {
      const huc = hucById.get(String(feature.properties?.huc8 || '')) || null;
      return buildDischargerCard(feature.properties || {}, base, huc, generatedAt);
    }
    const huc8 = String(feature.properties?.huc8 || '');
    return buildWatershedCard(feature.properties || {}, base, {
      children: huc12[huc8],
      dischargers: dischargers.get(huc8) || [],
      dischargersLoaded: echoReady,
      generatedAt,
    });
  };

  return { setVisibility, cardFor };
}
