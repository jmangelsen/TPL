import { Popup, type GeoJSONSource, type Map as MapLibreMap } from 'maplibre-gl';
import type { HighlightFeatureProps } from '../../../lib/outageBanner/intersectLines';
import { httpsUrl } from '../../../lib/outageBanner/sources';

export const OUTAGE_LINE_SOURCE = 'outage-banner-lines';
export const OUTAGE_AFFECTED_GLOW = 'outage-affected-glow';
export const OUTAGE_AFFECTED_CORE = 'outage-affected-core';
export const OUTAGE_REPORTED_GLOW = 'outage-reported-glow';
export const OUTAGE_REPORTED_CORE = 'outage-reported-core';

export const OUTAGE_LINE_LAYER_IDS = [
  OUTAGE_AFFECTED_GLOW,
  OUTAGE_AFFECTED_CORE,
  OUTAGE_REPORTED_GLOW,
  OUTAGE_REPORTED_CORE,
] as const;

const EMPTY: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };

const AFFECTED = '#FF3B30';
const AFFECTED_GLOW = '#FF6B63';
const REPORTED = '#FFD60A';
const REPORTED_GLOW = '#FF9F0A';

let popup: Popup | null = null;

export function registerOutageLineLayers(map: MapLibreMap) {
  if (!map.getSource(OUTAGE_LINE_SOURCE)) {
    map.addSource(OUTAGE_LINE_SOURCE, { type: 'geojson', data: EMPTY });
  }
  const coreWidth: any = ['interpolate', ['linear'], ['zoom'], 3, 1.4, 6, 2, 9, 3, 12, 4.5];
  const glowWidth: any = ['interpolate', ['linear'], ['zoom'], 3, 5, 6, 8, 9, 12, 12, 16];

  addLine(map, OUTAGE_AFFECTED_GLOW, 'affected', {
    'line-color': AFFECTED_GLOW,
    'line-width': glowWidth,
    'line-opacity': 0.45,
    'line-blur': 5,
  });
  addLine(map, OUTAGE_AFFECTED_CORE, 'affected', {
    'line-color': AFFECTED,
    'line-width': coreWidth,
    'line-opacity': 0.95,
  });
  addLine(map, OUTAGE_REPORTED_GLOW, 'reported', {
    'line-color': REPORTED_GLOW,
    'line-width': glowWidth,
    'line-opacity': 0.4,
    'line-blur': 4,
  });
  addLine(map, OUTAGE_REPORTED_CORE, 'reported', {
    'line-color': REPORTED,
    'line-width': coreWidth,
    'line-opacity': 1,
    'line-dasharray': [1.4, 1.1],
  });

  for (const id of [OUTAGE_AFFECTED_CORE, OUTAGE_REPORTED_CORE]) {
    if ((map as any).__outagePointer?.[id]) continue;
    map.on('mouseenter', id, () => { map.getCanvas().style.cursor = 'pointer'; });
    map.on('mouseleave', id, () => { map.getCanvas().style.cursor = ''; });
    (map as any).__outagePointer = { ...((map as any).__outagePointer || {}), [id]: true };
  }
}

function addLine(map: MapLibreMap, id: string, kind: 'affected' | 'reported', paint: Record<string, unknown>) {
  if (map.getLayer(id)) return;
  map.addLayer({
    id,
    type: 'line',
    source: OUTAGE_LINE_SOURCE,
    filter: ['==', ['get', 'outageKind'], kind],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint,
  } as any);
}

export function setOutageLineData(map: MapLibreMap, data: GeoJSON.FeatureCollection) {
  const source = map.getSource(OUTAGE_LINE_SOURCE) as GeoJSONSource | undefined;
  if (source?.setData) source.setData(data);
}

interface ClickPoint {
  point: { x: number; y: number };
  lngLat: { lng: number; lat: number };
}

/** Open the line tooltip when the click is on an outage overlay and not on a plant or substation. */
export function openOutageLinePopup(map: MapLibreMap, event: ClickPoint): boolean {
  const pad = 4;
  const box: [[number, number], [number, number]] = [
    [event.point.x - pad, event.point.y - pad],
    [event.point.x + pad, event.point.y + pad],
  ];
  const layers = OUTAGE_LINE_LAYER_IDS.filter((id) => map.getLayer(id));
  if (!layers.length) return false;
  const hits = map.queryRenderedFeatures(box, { layers: [...layers] });
  if (!hits.length) return false;
  const props = hits[0].properties as Partial<HighlightFeatureProps> | null;
  if (!props?.label) return false;
  showPopup(map, event.lngLat, props);
  return true;
}

function showPopup(map: MapLibreMap, lngLat: { lng: number; lat: number }, props: Partial<HighlightFeatureProps>) {
  popup?.remove();
  const root = document.createElement('div');
  root.className = 'tpl-outage-tip';

  const kicker = document.createElement('div');
  kicker.className = 'tpl-outage-tip-kicker' + (props.outageKind === 'reported' ? ' is-reported' : '');
  kicker.textContent = props.label || 'In affected area';
  root.appendChild(kicker);

  const title = document.createElement('div');
  title.className = 'tpl-outage-tip-title';
  title.textContent = props.eventTitles || 'Grid event';
  root.appendChild(title);

  const voltage = Number(props.voltage);
  if (Number.isFinite(voltage) && voltage > 0) {
    const line = document.createElement('div');
    line.className = 'tpl-outage-tip-line';
    const bits = [`${Math.round(voltage)} kV`];
    if (props.objectId != null && props.objectId !== ('' as unknown)) bits.push(`HIFLD ${props.objectId}`);
    line.textContent = bits.join(' · ');
    root.appendChild(line);
  }

  const honesty = document.createElement('div');
  honesty.className = 'tpl-outage-tip-honesty';
  honesty.textContent = props.honesty || '';
  root.appendChild(honesty);

  const meta = document.createElement('div');
  meta.className = 'tpl-outage-tip-meta';
  const stale = props.stale === 'yes' ? ' · stale' : '';
  meta.textContent = `${props.sourceLabel || 'Source'} · as of ${props.asOfLabel || 'unknown'} MT`.replace(' MT MT', ' MT') + stale;
  if (props.asOfLabel && props.asOfLabel.endsWith('MT')) {
    meta.textContent = `${props.sourceLabel || 'Source'} · as of ${props.asOfLabel}${stale}`;
  }
  root.appendChild(meta);

  const href = httpsUrl(props.sourceUrl);
  if (href) {
    const link = document.createElement('a');
    link.href = href;
    link.target = '_blank';
    link.rel = 'noreferrer';
    link.textContent = 'Source';
    root.appendChild(link);
  }

  popup = new Popup({ closeButton: true, closeOnClick: true, maxWidth: '280px', className: 'tpl-outage-popup', offset: 12 })
    .setLngLat([lngLat.lng, lngLat.lat])
    .setDOMContent(root)
    .addTo(map);
}
