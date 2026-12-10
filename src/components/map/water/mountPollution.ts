import type { Map as MlMap, MapGeoJSONFeature } from 'maplibre-gl';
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

export interface WatershedPollutionHandle {
  setVisibility: (v: PollutionVisibility) => void;
  cardFor: (feature: MapGeoJSONFeature, lngLat: [number, number], screen: { x: number; y: number }) => InspectedFeature;
}

const DATA = '/data/water/pollution';

export async function mountWatershedPollution(map: MlMap): Promise<WatershedPollutionHandle> {
  const [hucRes, echoRes, huc12Res, manRes] = await Promise.all([
    fetch(`${DATA}/huc8.geojson`),
    fetch(`${DATA}/echo-violations.geojson`),
    fetch(`${DATA}/huc12.json`),
    fetch(`${DATA}/manifest.json`),
  ]);
  if (!hucRes.ok || !echoRes.ok) throw new Error(`watershed pollution data HTTP ${hucRes.status}/${echoRes.status}`);
  const [hucFc, echoFc, huc12, manifest] = await Promise.all([
    hucRes.json() as Promise<any>,
    echoRes.json() as Promise<any>,
    (huc12Res.ok ? huc12Res.json() : Promise.resolve({})) as Promise<any>,
    (manRes.ok ? manRes.json() : Promise.resolve({})) as Promise<any>,
  ]);

  const hucById = new Map<string, any>();
  for (const f of hucFc.features || []) hucById.set(String(f.properties?.huc8 || f.id), f.properties);

  const dischargers = new Map<string, any[]>();
  for (const f of echoFc.features || []) {
    const huc = String(f.properties?.huc8 || '');
    if (!huc) continue;
    const list = dischargers.get(huc);
    if (list) list.push(f.properties);
    else dischargers.set(huc, [f.properties]);
  }
  for (const list of dischargers.values()) {
    list.sort((a, b) => Number(!!b.snc) - Number(!!a.snc) || String(a.name).localeCompare(String(b.name)));
  }

  const generatedAt = typeof manifest.generated_at === 'string' ? manifest.generated_at.slice(0, 10) : undefined;
  const before = map.getLayer('water-lakes-fill') ? 'water-lakes-fill' : undefined;

  if (!map.getSource(HUC_SOURCE)) {
    map.addSource(HUC_SOURCE, { type: 'geojson', data: hucFc });
    map.addLayer({
      id: HUC_FILL_ID,
      type: 'fill',
      source: HUC_SOURCE,
      paint: {
        'fill-color': shareFillColor('has_impairment', 'impairment_share'),
        'fill-opacity': 0.78,
      },
    }, before);
    map.addLayer({
      id: HUC_LINE_ID,
      type: 'line',
      source: HUC_SOURCE,
      paint: {
        'line-color': '#07161a',
        'line-width': 0.6,
        'line-opacity': 0.85,
      },
    }, before);
  }
  if (!map.getSource(ECHO_SOURCE)) {
    map.addSource(ECHO_SOURCE, { type: 'geojson', data: echoFc });
    map.addLayer({
      id: ECHO_LAYER_ID,
      type: 'circle',
      source: ECHO_SOURCE,
      paint: {
        // Small and faint at national zoom so the choropleth stays readable; larger at state zoom.
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 3, 1.15, 5.5, 2.4, 8, 5, 11, 7],
        'circle-color': ECHO_POINT_COLOR,
        'circle-opacity': ['interpolate', ['linear'], ['zoom'], 3, 0.55, 6, 0.88],
        'circle-stroke-color': '#1a1206',
        'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 3, 0, 6.5, 0.7],
      },
    });
  }

  const paintFor = (draftIndex: boolean) => {
    if (!map.getLayer(HUC_FILL_ID)) return;
    map.setPaintProperty(
      HUC_FILL_ID,
      'fill-color',
      draftIndex ? shareFillColor('has_index', 'draft_index') : shareFillColor('has_impairment', 'impairment_share'),
    );
  };

  const setVisibility = (v: PollutionVisibility) => {
    const watershed = v.watersheds ? 'visible' : 'none';
    const points = v.violations ? 'visible' : 'none';
    if (map.getLayer(HUC_FILL_ID)) map.setLayoutProperty(HUC_FILL_ID, 'visibility', watershed);
    if (map.getLayer(HUC_LINE_ID)) map.setLayoutProperty(HUC_LINE_ID, 'visibility', watershed);
    if (map.getLayer(ECHO_LAYER_ID)) map.setLayoutProperty(ECHO_LAYER_ID, 'visibility', points);
    paintFor(v.draftIndex);
  };

  const pointer = () => { map.getCanvas().style.cursor = 'pointer'; };
  const clear = () => { map.getCanvas().style.cursor = ''; };
  map.on('mousemove', HUC_FILL_ID, pointer);
  map.on('mouseleave', HUC_FILL_ID, clear);
  map.on('mousemove', ECHO_LAYER_ID, pointer);
  map.on('mouseleave', ECHO_LAYER_ID, clear);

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
      generatedAt,
    });
  };

  return { setVisibility, cardFor };
}
