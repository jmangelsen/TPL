import { useEffect, useRef, type MutableRefObject, type RefObject } from 'react';
import type { Map } from 'maplibre-gl';
import type { MapboxOverlay } from '@deck.gl/mapbox';
import { setDc3dDeckLayers } from './bridge';
import type { InspectedFeature } from '../InfoCard';
import { DC3D_CAMPUSES } from '../../../data/dc3d/campuses';
import { DC3D_MARKER_IMAGE, campusLandmarkIcon } from '../../../lib/dc3d/markerIcon';
import { markersVisible, modelsVisible } from '../../../lib/dc3d/lod';
import { loadDc3dGeometry } from '../../../lib/dc3d/load';
import { campusCard } from '../../../lib/dc3d/popup';
import { CAMPUS_LANDMARK } from '../../../lib/gridStyle';
import { sampleSeatingTerrain } from '../../../lib/terrain/drawnElevation';
import { campusSiteLights } from '../../../lib/terrain/modeledLights';
import { setModeledNightLights } from '../../../lib/terrain/nightPointLayer';
import { reloadGradedTerrain, setTerrainPadGroup, terrainPatchStats, type TerrainPad } from '../../../lib/terrain/gradeDem';
import type { DcCampus, DcGeometryCampus } from '../../../lib/dc3d/types';

type Dc3dLayers = typeof import('../../../lib/dc3d/layers');

type MapRef = RefObject<Map | null>;

const SOURCE = 'dc3d-campuses';
const MARKERS = 'dc3d-markers';
const LABELS = 'dc3d-marker-labels';
const SITE_SOURCE = 'dc3d-sites';
const SITE_FILL = 'dc3d-site-fill';
const SITE_LINE = 'dc3d-site-line';

function syncSites(map: Map, sites: { id: string; ring: [number, number][] }[], show: boolean): void {
  const data = {
    type: 'FeatureCollection' as const,
    features: sites.map((site) => ({
      type: 'Feature' as const,
      properties: { id: site.id },
      geometry: { type: 'Polygon' as const, coordinates: [site.ring] },
    })),
  };
  const source = map.getSource(SITE_SOURCE) as { setData?: (next: typeof data) => void } | undefined;
  if (source?.setData) source.setData(data);
  else if (!map.getSource(SITE_SOURCE)) map.addSource(SITE_SOURCE, { type: 'geojson', data });
  const before = map.getLayer(MARKERS) ? MARKERS : undefined;
  if (!map.getLayer(SITE_FILL) && map.getSource(SITE_SOURCE)) {
    map.addLayer({
      id: SITE_FILL,
      type: 'fill',
      source: SITE_SOURCE,
      paint: { 'fill-color': '#9aabb8', 'fill-opacity': 0.04 },
    }, before);
  }
  if (!map.getLayer(SITE_LINE) && map.getSource(SITE_SOURCE)) {
    map.addLayer({
      id: SITE_LINE,
      type: 'line',
      source: SITE_SOURCE,
      paint: { 'line-color': '#d5dee6', 'line-width': 1.35, 'line-opacity': 0.8 },
    }, before);
  }
  const vis = show && sites.length ? 'visible' : 'none';
  for (const id of [SITE_FILL, SITE_LINE]) {
    if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', vis);
  }
}

function markerData() {
  return {
    type: 'FeatureCollection' as const,
    features: DC3D_CAMPUSES.map((campus) => ({
      type: 'Feature' as const,
      geometry: { type: 'Point' as const, coordinates: [campus.lon, campus.lat] },
      properties: { id: campus.id, name: campus.name, mw: campus.mw },
    })),
  };
}

function ensureMarkers(map: Map): void {
  if (!map.hasImage(DC3D_MARKER_IMAGE)) {
    map.addImage(DC3D_MARKER_IMAGE, campusLandmarkIcon(), { sdf: true, pixelRatio: 2 });
  }
  if (!map.getSource(SOURCE)) {
    map.addSource(SOURCE, { type: 'geojson', data: markerData() });
  }
  if (!map.getLayer(MARKERS)) {
    map.addLayer({
      id: MARKERS,
      type: 'symbol',
      source: SOURCE,
      layout: {
        'icon-image': DC3D_MARKER_IMAGE,
        'icon-size': ['interpolate', ['linear'], ['zoom'], 3, 0.42, 7, 0.62, 11, 0.85, 13, 1],
        'icon-allow-overlap': true,
        'icon-ignore-placement': true,
        'icon-anchor': 'bottom',
        'icon-pitch-alignment': 'viewport',
        'icon-rotation-alignment': 'viewport',
      },
      paint: {
        'icon-color': CAMPUS_LANDMARK.color,
        'icon-halo-color': '#1A1206',
        'icon-halo-width': 1.4,
      },
    });
  }
  if (!map.getLayer(LABELS)) {
    map.addLayer({
      id: LABELS,
      type: 'symbol',
      source: SOURCE,
      minzoom: 8,
      layout: {
        'text-field': ['get', 'name'],
        'text-font': ['Noto Sans Regular'],
        'text-size': ['interpolate', ['linear'], ['zoom'], 8, 10, 11, 13],
        'text-variable-anchor': ['top', 'bottom', 'left', 'right'],
        'text-radial-offset': 0.85,
        'text-justify': 'auto',
        'text-max-width': 10,
        'text-pitch-alignment': 'viewport',
        'text-rotation-alignment': 'viewport',
        'text-allow-overlap': false,
        'text-ignore-placement': false,
        'text-padding': 6,
        'symbol-sort-key': ['*', -1, ['to-number', ['get', 'mw']]],
      },
      paint: {
        'text-color': '#F3E2BC',
        'text-halo-color': '#100C06',
        'text-halo-width': 1.2,
      },
    });
  }
}

function setMarkerVisibility(map: Map, show: boolean): void {
  const vis = show ? 'visible' : 'none';
  for (const id of [MARKERS, LABELS]) {
    if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', vis);
  }
}

function findCampus(id: string | undefined): DcCampus | undefined {
  if (!id) return undefined;
  return DC3D_CAMPUSES.find((c) => c.id === id);
}

/**
 * DC3D HOOK. Free tier: these campuses are not subscriber-gated.
 * 2D keeps the rest of the map and adds the landmark markers.
 * 3D loads footprints lazily and draws halls only at zoom >= 13, seated on the terrain.
 */
export function useDc3dCampuses(opts: {
  mapRef: MapRef;
  ready: boolean;
  mode3d: boolean;
  visible: boolean;
  onInspect: (card: InspectedFeature) => void;
  deckRef?: MutableRefObject<MapboxOverlay | null>;
}): void {
  const { mapRef, ready, mode3d, visible, onInspect } = opts;
  const onInspectRef = useRef(onInspect);
  onInspectRef.current = onInspect;
  const modeRef = useRef(mode3d);
  const visibleRef = useRef(visible);
  modeRef.current = mode3d;
  visibleRef.current = visible;
  const overlayRef = useRef<MapboxOverlay | null>(null);
  const geometryRef = useRef<DcGeometryCampus[] | null>(null);
  const layersRef = useRef<Dc3dLayers | null>(null);
  const padBook = useRef(new globalThis.Map<string, TerrainPad>());
  const padRev = useRef(0);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    ensureMarkers(map);
    setMarkerVisibility(map, visible && markersVisible(mode3d, map.getZoom()));

    const syncMarkers = () => {
      setMarkerVisibility(map, visibleRef.current && markersVisible(modeRef.current, map.getZoom()));
    };
    map.on('zoom', syncMarkers);
    return () => {
      map.off('zoom', syncMarkers);
    };
  }, [mapRef, ready, mode3d, visible]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;

    const onClick = (e: { point: { x: number; y: number }; lngLat: { lng: number; lat: number } }) => {
      if (!visibleRef.current) return;
      const showModels = modelsVisible(modeRef.current, map.getZoom());
      const overlay = opts.deckRef?.current ?? overlayRef.current;
      if (showModels && overlay && layersRef.current) {
        try {
          const hit = overlay.pickObject({
            x: e.point.x,
            y: e.point.y,
            radius: 8,
            layerIds: layersRef.current.DC3D_PICK_LAYER_IDS,
          });
          const campus = findCampus((hit?.object as { campusId?: string } | undefined)?.campusId);
          if (campus) {
            const pt = map.project([campus.lon, campus.lat]);
            onInspectRef.current(campusCard(campus, {
              lngLat: [campus.lon, campus.lat],
              screenPoint: { x: pt.x, y: pt.y },
              pinned: true,
            }));
            return;
          }
        } catch {
          /* overlay not ready */
        }
      }
      const layers = [MARKERS, LABELS].filter((id) => map.getLayer(id) && map.getLayoutProperty(id, 'visibility') !== 'none');
      if (!layers.length) return;
      const box: [[number, number], [number, number]] = [
        [e.point.x - 14, e.point.y - 18],
        [e.point.x + 14, e.point.y + 8],
      ];
      const feats = map.queryRenderedFeatures(box, { layers });
      const id = feats[0]?.properties?.id as string | undefined;
      const campus = findCampus(id);
      if (!campus) return;
      const pt = map.project([campus.lon, campus.lat]);
      onInspectRef.current(campusCard(campus, {
        lngLat: [campus.lon, campus.lat],
        screenPoint: { x: pt.x, y: pt.y },
        pinned: true,
      }));
    };

    const onMove = (e: { point: { x: number; y: number } }) => {
      const layers = [MARKERS].filter((id) => map.getLayer(id) && map.getLayoutProperty(id, 'visibility') !== 'none');
      if (!layers.length) {
        if (map.getCanvas().style.cursor === 'pointer') map.getCanvas().style.cursor = '';
        return;
      }
      const hits = map.queryRenderedFeatures([e.point.x, e.point.y], { layers });
      map.getCanvas().style.cursor = hits.length ? 'pointer' : '';
    };

    map.on('click', onClick);
    map.on('mousemove', onMove);
    return () => {
      map.off('click', onClick);
      map.off('mousemove', onMove);
    };
  }, [mapRef, ready]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || !mode3d) {
      setDc3dDeckLayers([]);
      setModeledNightLights('campus', []);
      return;
    }

    let cancelled = false;
    let raf = 0;
    const seatKey = { current: '' };

    const push = () => {
      const geometry = geometryRef.current;
      const layers = layersRef.current;
      if (!geometry || !layers || cancelled) return;
      if (!visibleRef.current || !modelsVisible(true, map.getZoom())) {
        setDc3dDeckLayers([]);
        setModeledNightLights('campus', []);
        syncSites(map, [], false);
        return;
      }
      const b = map.getBounds();
      const padLng = Math.abs(b.getEast() - b.getWest()) * 0.35;
      const padLat = Math.abs(b.getNorth() - b.getSouth()) * 0.35;
      const west = b.getWest() - padLng;
      const east = b.getEast() + padLng;
      const south = b.getSouth() - padLat;
      const north = b.getNorth() + padLat;
      const exaggeration = map.getTerrain()?.exaggeration || 1;
      const key = `${west.toFixed(2)}:${south.toFixed(2)}:${east.toFixed(2)}:${north.toFixed(2)}:${map.getZoom().toFixed(1)}:${exaggeration.toFixed(2)}`;
      const center = map.getCenter();
      const inView = geometry.filter((g) => {
        const campus = findCampus(g.id);
        if (!campus) return false;
        if (campus.lon >= west && campus.lon <= east && campus.lat >= south && campus.lat <= north) return true;
        const dy = (campus.lat - center.lat) * 111320;
        const dx = (campus.lon - center.lng) * 111320 * Math.cos((center.lat * Math.PI) / 180);
        return Math.hypot(dx, dy) < 2800;
      });
      if (!inView.length) {
        if (seatKey.current !== `empty:${key}`) {
          setDc3dDeckLayers([]);
          setModeledNightLights('campus', []);
          syncSites(map, [], false);
          seatKey.current = `empty:${key}`;
        }
        return;
      }
      const seat = (lng: number, lat: number) => sampleSeatingTerrain(map, lng, lat);
      const { missed, total } = layers.terrainMisses(inView, seat);
      const markerHit = inView.some((row) => {
        const campus = findCampus(row.id);
        return campus != null && seat(campus.lon, campus.lat) != null;
      });
      if (!markerHit && total && missed >= total * 0.45) {
        if (!seatKey.current) {
          setDc3dDeckLayers([]);
          setModeledNightLights('campus', []);
        }
        return;
      }
      if (seatKey.current === key) return;
      seatKey.current = key;
      const built = layers.dc3dLayers(inView, seat);
      setDc3dDeckLayers(built.layers);
      setModeledNightLights('campus', campusSiteLights(inView));
      syncSites(map, built.sites, true);
      let padsChanged = false;
      for (const pad of built.pads) {
        const next = { id: pad.id, ring: pad.ring, elevationM: pad.gradeZ / exaggeration };
        const prev = padBook.current.get(pad.id);
        if (!prev || Math.abs(prev.elevationM - next.elevationM) > 1.5) {
          padBook.current.set(pad.id, next);
          padsChanged = true;
        }
      }
      if (padsChanged) {
        const rev = setTerrainPadGroup('dc3d', [...padBook.current.values()]);
        if (rev !== padRev.current) {
          padRev.current = rev;
          reloadGradedTerrain(map);
        }
      }
      const seatReport = built.fit.map((row) => ({ ...row, name: findCampus(row.id)?.name ?? row.id }));
      const host = window as Window & { __dc3dSeat?: unknown; __dc3dPatch?: unknown };
      host.__dc3dSeat = seatReport;
      host.__dc3dPatch = terrainPatchStats();
    };

    const schedule = () => {
      if (raf) return;
      raf = window.requestAnimationFrame(() => {
        raf = 0;
        push();
      });
    };

    // deck.gl and the meshes load with 3D mode. 2D only draws the landmark markers.
    Promise.all([import('../../../lib/dc3d/layers'), loadDc3dGeometry()])
      .then(([layerMod, rows]) => {
        if (cancelled) return;
        layersRef.current = layerMod;
        geometryRef.current = rows;
        overlayRef.current = opts.deckRef?.current ?? overlayRef.current;
        push();
      })
      .catch((err) => console.warn('[dc3d] geometry failed', err));

    map.on('moveend', schedule);
    map.on('idle', schedule);
    map.on('terrain', schedule);
    const retry = window.setInterval(schedule, 800);
    return () => {
      cancelled = true;
      map.off('moveend', schedule);
      map.off('idle', schedule);
      map.off('terrain', schedule);
      window.clearInterval(retry);
      if (raf) window.cancelAnimationFrame(raf);
      syncSites(map, [], false);
      setModeledNightLights('campus', []);
      padBook.current.clear();
      padRev.current = setTerrainPadGroup('dc3d', []);
      reloadGradedTerrain(map);
    };
  }, [mapRef, ready, mode3d, visible, opts.deckRef]);

  useEffect(() => {
    return () => {
      overlayRef.current = null;
      setDc3dDeckLayers([]);
    };
  }, [mapRef]);
}
