import { useEffect, useRef, type MutableRefObject, type RefObject } from 'react';
import type { IControl, Map } from 'maplibre-gl';
import type { MapboxOverlay } from '@deck.gl/mapbox';
import type { InspectedFeature } from '../InfoCard';
import { DC3D_CAMPUSES } from '../../../data/dc3d/campuses';
import { DC3D_MARKER_IMAGE, campusLandmarkIcon } from '../../../lib/dc3d/markerIcon';
import { markersVisible, modelsVisible } from '../../../lib/dc3d/lod';
import { loadDc3dGeometry } from '../../../lib/dc3d/load';
import { campusCard } from '../../../lib/dc3d/popup';
import { CAMPUS_LANDMARK } from '../../../lib/gridStyle';
import type { DcCampus, DcGeometryCampus } from '../../../lib/dc3d/types';

type Dc3dLayers = typeof import('../../../lib/dc3d/layers');

type MapRef = RefObject<Map | null>;

const SOURCE = 'dc3d-campuses';
const MARKERS = 'dc3d-markers';
const LABELS = 'dc3d-marker-labels';

/**
 * deck.gl 9.3 still reads map.transform, which MapLibre 6 removed.
 * Copied here so this module does not edit the terrain overlay.
 */
function shimDeckTransform(map: Map): void {
  const target = map as Map & { __tplDeckTransform?: boolean; transform?: unknown };
  if (target.__tplDeckTransform) return;
  const shim = {
    get elevation() {
      try {
        return map.getCameraTargetElevation();
      } catch {
        return 0;
      }
    },
    get height() {
      return map.getCanvas()?.clientHeight || 1;
    },
  };
  Object.defineProperty(target, 'transform', { configurable: true, get: () => shim });
  target.__tplDeckTransform = true;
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
      if (showModels && overlayRef.current && layersRef.current) {
        try {
          const hit = overlayRef.current.pickObject({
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
      overlayRef.current?.setProps({ layers: [] });
      return;
    }

    let cancelled = false;
    let raf = 0;
    const seatKey = { current: '' };

    const push = () => {
      const overlay = overlayRef.current;
      const geometry = geometryRef.current;
      const layers = layersRef.current;
      if (!overlay || !geometry || !layers || cancelled) return;
      if (!visibleRef.current || !modelsVisible(true, map.getZoom())) {
        overlay.setProps({ layers: [] });
        return;
      }
      const b = map.getBounds();
      const padLng = Math.abs(b.getEast() - b.getWest()) * 0.35;
      const padLat = Math.abs(b.getNorth() - b.getSouth()) * 0.35;
      const west = b.getWest() - padLng;
      const east = b.getEast() + padLng;
      const south = b.getSouth() - padLat;
      const north = b.getNorth() + padLat;
      const key = `${west.toFixed(2)}:${south.toFixed(2)}:${east.toFixed(2)}:${north.toFixed(2)}:${map.getZoom().toFixed(1)}`;
      const inView = geometry.filter((g) => {
        const campus = findCampus(g.id);
        if (!campus) return false;
        return campus.lon >= west && campus.lon <= east && campus.lat >= south && campus.lat <= north;
      });
      if (!inView.length) {
        overlay.setProps({ layers: [] });
        seatKey.current = key;
        return;
      }
      const seat = (lng: number, lat: number) => map.queryTerrainElevation([lng, lat]);
      const { missed, total } = layers.terrainMisses(inView, seat);
      if (total && missed >= total * 0.45) {
        if (!seatKey.current) overlay.setProps({ layers: [] });
        return;
      }
      seatKey.current = key;
      overlay.setProps({ layers: layers.dc3dLayers(inView, seat) });
    };

    const schedule = () => {
      if (raf) return;
      raf = window.requestAnimationFrame(() => {
        raf = 0;
        push();
      });
    };

    // deck.gl and the meshes load with 3D mode. 2D only draws the landmark markers.
    Promise.all([import('@deck.gl/mapbox'), import('../../../lib/dc3d/layers'), loadDc3dGeometry()])
      .then(([deckMod, layerMod, rows]) => {
        if (cancelled) return;
        layersRef.current = layerMod;
        geometryRef.current = rows;
        if (!overlayRef.current) {
          try {
            shimDeckTransform(map);
            const overlay = new deckMod.MapboxOverlay({ interleaved: true, layers: [] });
            map.addControl(overlay as unknown as IControl);
            overlayRef.current = overlay;
            if (opts.deckRef) opts.deckRef.current = overlay;
          } catch (err) {
            console.warn('[dc3d] overlay unavailable', err);
            return;
          }
        }
        push();
      })
      .catch((err) => console.warn('[dc3d] geometry failed', err));

    map.on('moveend', schedule);
    map.on('idle', schedule);
    return () => {
      cancelled = true;
      map.off('moveend', schedule);
      map.off('idle', schedule);
      if (raf) window.cancelAnimationFrame(raf);
    };
  }, [mapRef, ready, mode3d, visible, opts.deckRef]);

  useEffect(() => {
    return () => {
      const map = mapRef.current;
      const overlay = overlayRef.current;
      overlayRef.current = null;
      if (map && overlay) {
        try {
          map.removeControl(overlay as unknown as IControl);
        } catch {
          /* map already gone */
        }
      }
    };
  }, [mapRef]);
}
