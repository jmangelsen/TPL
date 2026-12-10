import React, { useEffect, useRef, useState } from 'react';
import type { Feature, FeatureCollection, LineString, MultiLineString, Point } from 'geojson';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { BASEMAP_STYLE, installMissingStyleImages } from '../../lib/basemap';
import { restyleBasemap } from '../../lib/gridTheme';
import type { MapData } from '../../lib/mapData';
import { footprintFeature, type LonLat } from '../../lib/testfit/footprint';
import type { MapCallout } from '../../lib/testfit/spec';
import { addPublicGridLayers, addTestFitOverlayLayers, setTileHighlight } from '../../lib/testfit/gridLayers';
import { LINE_SEARCH_MILES, type RawFeature } from '../../lib/testfit/nearest';
import { probeCenters, viewportRadiusMiles } from '../../lib/testfit/probeWindow';
import type { MapHighlight } from '../../lib/testfit/report';

export interface ProbeHits {
  lines: RawFeature[];
  subs: RawFeature[];
}

export interface TestFitMapHandle {
  flyTo: (center: LonLat, zoom: number) => void;
  getCenter: () => LonLat | null;
  unprojectClient: (clientX: number, clientY: number) => LonLat | null;
  probe: (center: LonLat) => Promise<ProbeHits>;
}

interface Props {
  mapData: MapData | null;
  center: LonLat | null;
  acres: number;
  rotationDeg: number;
  highlight: MapHighlight | null;
  callout?: MapCallout | null;
  armed: boolean;
  onPlace: (center: LonLat) => void;
  onMove: (center: LonLat) => void;
  onMoveEnd: () => void;
  onReady: (handle: TestFitMapHandle) => void;
}

const EMPTY: FeatureCollection = { type: 'FeatureCollection', features: [] };
/** Zoom 9 is the only tile zoom that still includes 69 kV lines. */
const PROBE_ZOOM = 9;
/** Square probe. At zoom 9 this covers the 80 mile search across the lower 48. */
const PROBE_PX = 1280;

function asRaw(features: { geometry?: unknown; properties?: unknown }[]): RawFeature[] {
  return features.map((feature) => ({
    geometry: feature.geometry as RawFeature['geometry'],
    properties: (feature.properties || {}) as Record<string, unknown>,
  }));
}

function highlightData(highlight: MapHighlight | null): FeatureCollection {
  if (!highlight) return EMPTY;
  const features: Feature[] = [];
  if (highlight.sub) {
    const geometry: Point = { type: 'Point', coordinates: highlight.sub };
    features.push({ type: 'Feature', properties: { role: 'sub' }, geometry });
  }
  const pushLine = (geometry: LineString | MultiLineString | null, role: string) => {
    if (!geometry) return;
    features.push({ type: 'Feature', properties: { role }, geometry });
  };
  pushLine(highlight.nearestLine, 'nearest');
  pushLine(highlight.qualifyingLine, 'qualifying');
  return { type: 'FeatureCollection', features };
}

function fillCallout(el: HTMLElement, callout: MapCallout) {
  el.replaceChildren();
  el.className = `tf-callout${callout.blocked ? ' is-block' : ''}`;
  el.dataset.testid = 'testfit-map-callout';
  const kicker = document.createElement('p');
  kicker.className = 'tf-kicker';
  kicker.textContent = 'Rule of thumb';
  const title = document.createElement('strong');
  title.textContent = callout.title;
  el.append(kicker, title);
  if (callout.banner) {
    const banner = document.createElement('p');
    banner.className = 'tf-banner';
    banner.textContent = callout.banner;
    el.append(banner);
  }
  const list = document.createElement('ul');
  callout.rows.forEach((row) => {
    const item = document.createElement('li');
    const label = document.createElement('span');
    label.textContent = row.label;
    const value = document.createElement('strong');
    value.textContent = row.value;
    item.append(label, value);
    list.append(item);
  });
  const note = document.createElement('p');
  note.className = 'tf-note';
  note.textContent = callout.footnote;
  el.append(list, note);
}

export function TestFitMap({
  mapData, center, acres, rotationDeg, highlight, callout, armed, onPlace, onMove, onMoveEnd, onReady,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const probeRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const probeMapRef = useRef<maplibregl.Map | null>(null);
  const [ready, setReady] = useState(false);
  const [mapError, setMapError] = useState<string | null>(null);
  const layersRef = useRef(false);
  const markerRef = useRef<maplibregl.Marker | null>(null);
  const calloutRef = useRef<HTMLDivElement | null>(null);
  const centerRef = useRef(center);
  const armedRef = useRef(armed);
  const onPlaceRef = useRef(onPlace);
  const onMoveRef = useRef(onMove);
  const onMoveEndRef = useRef(onMoveEnd);
  centerRef.current = center;
  armedRef.current = armed;
  onPlaceRef.current = onPlace;
  onMoveRef.current = onMove;
  onMoveEndRef.current = onMoveEnd;

  useEffect(() => {
    const container = containerRef.current;
    const probeNode = probeRef.current;
    if (!container || !probeNode || mapRef.current) return;

    const map = new maplibregl.Map({
      container,
      style: BASEMAP_STYLE,
      center: [-98.5795, 39.8283],
      zoom: 4,
      attributionControl: false,
    });
    installMissingStyleImages(map);
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-left');
    map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-right');
    map.dragRotate.disable();
    map.touchZoomRotate.disableRotation();

    map.on('error', (event: { sourceId?: string; error?: { message?: string } }) => {
      if (event.sourceId === 'tpl-power-tiles' || String(event.error?.message || '').includes('/tiles/power/')) return;
      setMapError(event.error?.message || 'Basemap failed to load');
    });
    let dragging = false;
    let moved = false;
    let start: LonLat | null = null;
    let origin: LonLat | null = null;

    const beginDrag = (event: { lngLat: { lng: number; lat: number }; preventDefault: () => void }) => {
      if (armedRef.current || !centerRef.current) return;
      dragging = true;
      moved = false;
      start = [event.lngLat.lng, event.lngLat.lat];
      origin = centerRef.current;
      map.dragPan.disable();
      event.preventDefault();
    };
    const moveDrag = (event: { lngLat: { lng: number; lat: number } }) => {
      if (!dragging || !start || !origin) return;
      moved = true;
      onMoveRef.current([
        origin[0] + (event.lngLat.lng - start[0]),
        origin[1] + (event.lngLat.lat - start[1]),
      ]);
    };
    const endDrag = () => {
      if (!dragging) return;
      dragging = false;
      map.dragPan.enable();
      if (moved) onMoveEndRef.current();
    };

    map.on('load', () => {
      restyleBasemap(map);
      addTestFitOverlayLayers(map);
      map.on('mousedown', 'testfit-footprint-fill', beginDrag);
      map.on('touchstart', 'testfit-footprint-fill', beginDrag);
      map.resize();
      setMapError(null);
      setReady(true);
    });
    map.on('mousemove', moveDrag);
    map.on('touchmove', moveDrag);
    map.on('mouseup', endDrag);
    map.on('touchend', endDrag);
    map.on('click', (event) => {
      if (moved) {
        moved = false;
        return;
      }
      if (!armedRef.current) return;
      onPlaceRef.current([event.lngLat.lng, event.lngLat.lat]);
    });

    const probe = new maplibregl.Map({
      container: probeNode,
      style: { version: 8, sources: {}, layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#000' } }] },
      center: [-98.5795, 39.8283],
      zoom: PROBE_ZOOM,
      interactive: false,
      attributionControl: false,
      fadeDuration: 0,
    });
    let probeLoaded = false;
    const waiters: (() => void)[] = [];
    probe.on('load', () => {
      probe.addSource('tpl-power-tiles', {
        type: 'vector',
        tiles: [`${window.location.origin}/tiles/power/{z}/{x}/{y}.pbf`],
        minzoom: 0,
        maxzoom: 9,
      });
      probe.addLayer({ id: 'probe-lines', type: 'line', source: 'tpl-power-tiles', 'source-layer': 'transmission', paint: { 'line-width': 1, 'line-color': '#fff' } });
      probe.addLayer({ id: 'probe-subs', type: 'circle', source: 'tpl-power-tiles', 'source-layer': 'substations', paint: { 'circle-radius': 2, 'circle-color': '#fff' } });
      probeLoaded = true;
      waiters.splice(0).forEach((fn) => fn());
    });
    probe.on('error', () => {
      /* Missing power tiles are non-fatal; the report falls back to the local extract. */
    });

    const readProbe = (): ProbeHits => {
      try {
        return {
          lines: asRaw(probe.querySourceFeatures('tpl-power-tiles', { sourceLayer: 'transmission' })),
          subs: asRaw(probe.querySourceFeatures('tpl-power-tiles', { sourceLayer: 'substations' })),
        };
      } catch {
        return { lines: [], subs: [] };
      }
    };

    const whenProbeReady = () => new Promise<void>((resolve) => {
      if (probeLoaded) resolve();
      else waiters.push(resolve);
    });

    const jumpProbe = (next: LonLat) => new Promise<ProbeHits>((resolve) => {
      const current = probe.getCenter();
      const same = Math.abs(current.lng - next[0]) < 1e-4
        && Math.abs(current.lat - next[1]) < 1e-4
        && Math.abs(probe.getZoom() - PROBE_ZOOM) < 0.01;
      if (same && probe.loaded() && probe.areTilesLoaded() && probe.getSource('tpl-power-tiles')) {
        resolve(readProbe());
        return;
      }
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        probe.off('idle', finish);
        resolve(readProbe());
      };
      probe.on('idle', finish);
      probe.jumpTo({ center: next, zoom: PROBE_ZOOM });
      window.setTimeout(finish, 7000);
    });

    const handle: TestFitMapHandle = {
      flyTo: (next, zoom) => map.flyTo({ center: next, zoom, duration: 700, essential: true }),
      getCenter: () => {
        const c = map.getCenter();
        return [c.lng, c.lat];
      },
      unprojectClient: (clientX, clientY) => {
        const rect = container.getBoundingClientRect();
        if (clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom) return null;
        const ll = map.unproject([clientX - rect.left, clientY - rect.top]);
        return [ll.lng, ll.lat];
      },
      probe: (next) => whenProbeReady().then(async () => {
        const viewRadius = viewportRadiusMiles(next[1], PROBE_PX, PROBE_ZOOM);
        const centers = probeCenters(next, LINE_SEARCH_MILES, viewRadius);
        const lines: RawFeature[] = [];
        const subs: RawFeature[] = [];
        for (const center of centers) {
          const hits = await jumpProbe(center);
          lines.push(...hits.lines);
          subs.push(...hits.subs);
        }
        return { lines, subs };
      }),
    };

    mapRef.current = map;
    probeMapRef.current = probe;
    onReady(handle);

    return () => {
      markerRef.current?.remove();
      markerRef.current = null;
      calloutRef.current = null;
      map.remove();
      probe.remove();
      mapRef.current = null;
      probeMapRef.current = null;
      layersRef.current = false;
    };
  }, [onReady]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || !mapData || layersRef.current) return;
    addPublicGridLayers(map, mapData);
    addTestFitOverlayLayers(map);
    layersRef.current = true;
  }, [mapData, ready]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || !map.getSource('testfit-footprint')) return;
    const source = map.getSource('testfit-footprint') as maplibregl.GeoJSONSource;
    source.setData(center ? footprintFeature(center, acres, rotationDeg) : EMPTY);
  }, [center, acres, rotationDeg, ready]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    if (!center || !callout) {
      markerRef.current?.remove();
      markerRef.current = null;
      calloutRef.current = null;
      return;
    }
    if (!markerRef.current || !calloutRef.current) {
      const element = document.createElement('div');
      calloutRef.current = element;
      markerRef.current = new maplibregl.Marker({ element, anchor: 'bottom', offset: [0, -72] }).setLngLat(center).addTo(map);
    }
    markerRef.current.setLngLat(center);
    fillCallout(calloutRef.current, callout);
  }, [center, callout, ready]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || !map.getSource('testfit-highlight')) return;
    const source = map.getSource('testfit-highlight') as maplibregl.GeoJSONSource;
    source.setData(highlightData(highlight));
    const lineIds = [highlight?.nearestObjectId, highlight?.qualifyingObjectId].filter((id): id is string => !!id);
    setTileHighlight(map, lineIds, highlight?.subObjectId ?? null);
  }, [highlight, ready]);

  return (
    <div className="tf-map">
      <div ref={containerRef} className="tf-map-canvas" />
      <div ref={probeRef} className="tf-probe" aria-hidden="true" />
      {mapError && <div className="tf-map-error">Map unavailable: {mapError}</div>}
      {armed && <div className="tf-arm-banner">Tap the map to drop the footprint</div>}
    </div>
  );
}
