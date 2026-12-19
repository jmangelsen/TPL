import { useEffect, useRef, type MutableRefObject, type RefObject } from 'react';
import type { IControl, Map } from 'maplibre-gl';
import type { FeatureCollection, Point } from 'geojson';
import { MapboxOverlay } from '@deck.gl/mapbox';
import { isCameraMoving } from '../../../lib/map/cameraMotion';
import { attachPerfFrames } from '../../../lib/map/perf';
import { offsetMeters } from '../../../lib/terrain/analysis';
import { getLighting, sceneEffects, subscribeLighting } from '../../../lib/terrain/lighting';
import { applyCamera3d, syncContextLines, syncVoltageLift } from '../../../lib/terrain/mode3d';
import { attachMiddleOrbit, detachMiddleOrbit } from '../../../lib/terrain/navigate';
import {
  columnData,
  columnElevationScale,
  minPlantMw,
  pickPlantColumn,
  plantColumnLayer,
  seatColumns,
  type ColumnDatum,
} from '../../../lib/terrain/plantColumns';
// GRID3D HOOK — realistic towers, wires, and plant models (src/components/map/grid3d).
import { getGrid3dDeckLayers, subscribeGrid3dDeckLayers } from '../grid3d/bridge';
import { getDc3dDeckLayers, subscribeDc3dDeckLayers } from '../dc3d/bridge';
import { getCityDeckLayers, subscribeCityDeckLayers } from '../../../lib/terrain/cityBridge';
import { getPlaceDeckLayers, subscribePlaceDeckLayers } from '../../../lib/places/localExtract';
import { getNightDeckLayers, subscribeNightDeckLayers } from '../../../lib/terrain/nightBridge';
import { getXrayDeckLayers, subscribeXrayDeckLayers } from '../../../lib/map/xrayBridge';

type MapRef = RefObject<Map | null>;

/**
 * deck.gl 9.3 reads `map.transform.elevation` to seat its camera on terrain.
 * MapLibre 6 removed `transform`. This stand-in supplies the two fields deck still
 * reads, from the public camera, so the overlay does not throw when 3D turns on.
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

/** Pitch, bearing, and the Terrarium mesh. Off leaves the map north-up and flat. */
export function useTerrainCamera(mapRef: MapRef, ready: boolean, on: boolean): void {
  const seen = useRef(false);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const animate = seen.current;
    seen.current = true;
    const stop = applyCamera3d(map, on, animate);
    if (on) attachMiddleOrbit(map);
    return () => {
      detachMiddleOrbit(map);
      stop();
    };
  }, [mapRef, ready, on]);
}

/** Re-apply voltage lift when the trace layers show up after a click. */
export function useVoltageLift(mapRef: MapRef, ready: boolean, on: boolean, highlightPx: number): void {
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const apply = () => syncVoltageLift(map, on, highlightPx);
    apply();
    if (!on) return;
    map.on('idle', apply);
    return () => {
      map.off('idle', apply);
    };
  }, [mapRef, ready, on, highlightPx]);
}

export function useContextLineStyle(mapRef: MapRef, ready: boolean, on: boolean): void {
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const apply = () => syncContextLines(map, on);
    apply();
    if (!on) return;
    map.on('idle', apply);
    return () => {
      map.off('idle', apply);
    };
  }, [mapRef, ready, on]);
}

/**
 * Extruded plant columns on the MapLibre map via deck.gl's MapboxOverlay.
 * The overlay is created the first time 3D is turned on and cleared when it is off.
 */
export function usePlantColumns(
  mapRef: MapRef,
  ready: boolean,
  active: boolean,
  plants: FeatureCollection<Point> | null | undefined,
  techOn: Record<string, boolean> | null,
  deckRef: MutableRefObject<MapboxOverlay | null>,
  /** Analysis view. Realistic view passes false and supplies its own layers via the grid3d bridge. */
  showColumns = true,
): void {
  const plantsRef = useRef(plants);
  const techRef = useRef(techOn);
  const activeRef = useRef(active);
  const columnsRef = useRef(showColumns);
  plantsRef.current = plants;
  techRef.current = techOn;
  activeRef.current = active;
  columnsRef.current = showColumns;

  useEffect(() => {
    return () => {
      const map = mapRef.current;
      const overlay = deckRef.current;
      deckRef.current = null;
      if (map && overlay) {
        try {
          map.removeControl(overlay as unknown as IControl);
        } catch {
          /* map already removed */
        }
      }
    };
  }, [mapRef, deckRef]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;

    const ensure = () => {
      if (deckRef.current) return deckRef.current;
      try {
        shimDeckTransform(map);
        const layers = map.getStyle()?.layers ?? [];
        const beforeId = ['highway_name_other', 'highway_name_motorway', 'place_suburb', 'place_city']
          .find((id) => layers.some((layer) => layer.id === id));
        const overlay = new MapboxOverlay({
          interleaved: true,
          layers: [],
          beforeId,
          useDevicePixels: 1,
        } as ConstructorParameters<typeof MapboxOverlay>[0]);
        map.addControl(overlay as unknown as IControl);
        deckRef.current = overlay;
        return overlay;
      } catch (err) {
        console.warn('[3d] plant columns unavailable', err);
        return null;
      }
    };

    if (!active) {
      deckRef.current?.setProps({ layers: [] });
      return;
    }

    const overlay = ensure();
    if (!overlay) return;
    attachPerfFrames();
    let lightKey = '';
    let lights = sceneEffects(map);
    let prevLayers: unknown[] = [];
    let moving = false;
    const sceneLayers = (columns: unknown[] = []) => {
      const place = getPlaceDeckLayers();
      const water = place.filter((layer) => {
        const id = String((layer as { id?: string }).id ?? '');
        return id === 'tpl-place-water' || id === 'tpl-place-water-sheen' || id === 'tpl-place-riparian' || id === 'tpl-place-waterway';
      });
      const rest = place.filter((layer) => !water.includes(layer));
      // Water sits under the road surface so a creek does not paint across a crossing.
      return [...water, ...getCityDeckLayers(), ...getNightDeckLayers(), ...columns, ...rest, ...getGrid3dDeckLayers(), ...getDc3dDeckLayers(), ...getXrayDeckLayers()];
    };
    const paint = (layers: unknown[]) => {
      const center = map.getCenter();
      const light = getLighting();
      const nextKey = `${light.preset}|${light.hour.toFixed(2)}|${light.shadows ? 1 : 0}|${center.lng.toFixed(1)}|${center.lat.toFixed(1)}|${map.getZoom().toFixed(0)}|${map.getPitch() < 20 ? 0 : 1}|${moving ? 1 : 0}`;
      const sameLayers = layers.length === prevLayers.length && layers.every((layer, index) => layer === prevLayers[index]);
      if (sameLayers && nextKey === lightKey) return;
      if (nextKey !== lightKey) {
        lightKey = nextKey;
        lights = sceneEffects(map);
      }
      prevLayers = layers;
      const flat = map.getPitch() < 20 && map.getZoom() < 14.2;
      overlay.setProps({
        layers: layers as never,
        effects: lights,
        useDevicePixels: isCameraMoving() ? 1 : Math.min(1.25, window.devicePixelRatio || 1),
      });
    };
    let data: ColumnDatum[] = [];
    let columnLayer: ReturnType<typeof plantColumnLayer> | null = null;
    let columnStamp = '';
    let seatVersion = 0;
    let bucket = -1;
    let seatKey = '';
    let raf = 0;
    let lastZoom = -1;

    const viewBounds = () => {
      // A pitched getBounds() includes the horizon. Keep columns in a disk around the camera.
      const center = map.getCenter();
      const zoom = map.getZoom();
      const radiusM = Math.min(70_000, Math.max(8_000, 180_000 / 2 ** Math.max(0, zoom - 8)));
      const [west] = offsetMeters(center.lng, center.lat, -radiusM, 0);
      const [east] = offsetMeters(center.lng, center.lat, radiusM, 0);
      const [, south] = offsetMeters(center.lng, center.lat, 0, -radiusM);
      const [, north] = offsetMeters(center.lng, center.lat, 0, radiusM);
      return { west, east, south, north };
    };

    const push = (reseat: boolean) => {
      if (!activeRef.current) {
        overlay.setProps({ layers: [], effects: [] });
        return;
      }
      const zoom = map.getZoom();
      const nextBucket = minPlantMw(zoom);
      const bounds = viewBounds();
      const ex = map.getTerrain()?.exaggeration ?? 1;
      const key = `${ex.toFixed(2)}:${nextBucket}:${bounds.west.toFixed(1)}:${bounds.south.toFixed(1)}:${bounds.east.toFixed(1)}:${bounds.north.toFixed(1)}:${zoom.toFixed(1)}`;
      if (columnsRef.current && (nextBucket !== bucket || key !== seatKey || data.length === 0)) {
        bucket = nextBucket;
        data = columnData(plantsRef.current, techRef.current, zoom, bounds);
        reseat = true;
      }
      if (reseat && columnsRef.current && data.length) {
        if (key !== seatKey) {
          const missed = seatColumns(map, data);
          seatVersion += 1;
          // Terrain tiles are still loading. Keep the previous columns rather than planting them at sea level.
          if (missed >= data.length * 0.45) {
            if (seatVersion === 1) paint(sceneLayers());
            return;
          }
          seatKey = key;
        }
      }
      const lat = map.getCenter().lat;
      // GRID3D HOOK — append towers, wires, and plant models.
      const columnSig = `${seatVersion}:${data.length}:${zoom.toFixed(1)}:${lat.toFixed(2)}`;
      if (!columnsRef.current || !data.length) columnLayer = null;
      else if (columnSig !== columnStamp) {
        columnStamp = columnSig;
        columnLayer = plantColumnLayer(data, columnElevationScale(zoom, lat), seatVersion);
      }
      const columns = columnLayer ? [columnLayer] : [];
      paint(sceneLayers(columns));
    };

    const onMove = () => {
      if (map.isMoving() || map.isZooming() || map.isRotating() || isCameraMoving()) {
        if (!moving) {
          moving = true;
          push(false);
        }
        return;
      }
      if (raf) return;
      raf = window.requestAnimationFrame(() => {
        raf = 0;
        if (isCameraMoving()) return;
        const zoom = map.getZoom();
        if (Math.abs(zoom - lastZoom) < 0.03) return;
        lastZoom = zoom;
        push(false);
      });
    };
    const onMoveEnd = () => {
      moving = false;
      push(false);
    };
    const onIdle = () => push(true);

    push(true);
    map.on('move', onMove);
    map.on('moveend', onMoveEnd);
    map.on('idle', onIdle);
    map.on('terrain', onIdle);
    const unsubGrid = subscribeGrid3dDeckLayers(() => push(false));
    const unsubDc = subscribeDc3dDeckLayers(() => push(false));
    const unsubNight = subscribeNightDeckLayers(() => push(false));
    const unsubCity = subscribeCityDeckLayers(() => push(false));
    const unsubPlace = subscribePlaceDeckLayers(() => push(false));
    const unsubXray = subscribeXrayDeckLayers(() => push(false));
    const unsubLight = subscribeLighting(() => {
      lightKey = '';
      push(false);
    });

    let wasColumn = false;
    const onMouse = (event: { point: { x: number; y: number } }) => {
      if ((map as Map & { __tplDraw?: boolean }).__tplDraw) return;
      const hit = pickPlantColumn(deckRef.current, event.point.x, event.point.y);
      if (hit) {
        map.getCanvas().style.cursor = 'pointer';
        wasColumn = true;
      } else if (wasColumn) {
        map.getCanvas().style.cursor = '';
        wasColumn = false;
      }
    };
    map.on('mousemove', onMouse);

    return () => {
      unsubGrid();
      unsubDc();
      unsubNight();
      unsubCity();
      unsubPlace();
      unsubXray();
      unsubLight();
      if (raf) window.cancelAnimationFrame(raf);
      map.off('move', onMove);
      map.off('moveend', onMoveEnd);
      map.off('idle', onIdle);
      map.off('terrain', onIdle);
      map.off('mousemove', onMouse);
      overlay.setProps({ layers: [] });
    };
  }, [mapRef, ready, active, plants, techOn, deckRef, showColumns]);
}
