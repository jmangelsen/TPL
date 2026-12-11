import { useEffect, useState, type RefObject } from 'react';
import type { FeatureCollection, Point } from 'geojson';
import type { Map } from 'maplibre-gl';
import { sampleSeatingTerrain } from '../../../lib/terrain/drawnElevation';
import { groundBBox } from '../../../lib/grid3d/geo';
import { GRID3D_DETAIL_MIN_ZOOM } from '../../../lib/grid3d/lod';
import { clearGridRecords } from '../../../lib/grid3d/records';
import { setGrid3dDeckLayers } from './bridge';
import { reloadGradedTerrain, setTerrainPadGroup, type TerrainPad } from '../../../lib/terrain/gradeDem';
import { syncFallbackLines } from '../../../lib/grid3d/lineMask';
import { seatBuildingsUnderLines } from '../../../lib/terrain/mode3d';

type Runtime = typeof import('../../../lib/grid3d/runtime');
type BundleResult = Awaited<ReturnType<Runtime['loadBundle']>>;

export type Grid3dStatus = { detail: boolean; note: string; linesLive: boolean };

/**
 * Loads realistic grid assets only while 3D realistic view is on.
 * 2D never imports the model code. Deck layers go through the bridge in
 * this folder; usePlantColumns appends them to the overlay.
 */
export function useGrid3dAssets(opts: {
  mapRef: RefObject<Map | null>;
  ready: boolean;
  enabled: boolean;
  plants: FeatureCollection<Point> | null | undefined;
  techOn: Record<string, boolean> | null;
  bands: Record<string, boolean> | null;
  plantsVisible: boolean;
  transmissionVisible: boolean;
  spin: boolean;
}): Grid3dStatus {
  const [detail, setDetail] = useState(false);
  const [note, setNote] = useState('');
  const [linesLive, setLinesLive] = useState(false);

  useEffect(() => {
    const map = opts.mapRef.current;
    if (!opts.enabled || !opts.ready || !map) {
      setDetail(false);
      setLinesLive(false);
      setNote('');
      setGrid3dDeckLayers([]);
      clearGridRecords();
      return;
    }

    let dead = false;
    let timer = 0;
    let terrainTimer = 0;
    let spinTimer = 0;
    let spinDeg = 0;
    let padRev = 0;
    let abort: AbortController | null = null;
    let loaded: BundleResult | null = null;
    let lastKey = '';
    let awaitingTerrain = true;
    let generation = 0;
    let sourcesPending = false;
    let inflightBox: string | null = null;
    let coveredBox: string | null = null;
    const runtimePromise: Promise<Runtime> = import('../../../lib/grid3d/runtime');

    const clearSpin = () => {
      if (spinTimer) window.clearInterval(spinTimer);
      spinTimer = 0;
    };

    const stop = async () => {
      clearSpin();
      const runtime = await runtimePromise;
      if (dead) return;
      runtime.resetLayers();
      setGrid3dDeckLayers([]);
      clearGridRecords();
      const live = opts.mapRef.current;
      if (live) {
        runtime.clearDrape(live);
        syncFallbackLines(live, [], false);
      }
      lastKey = '';
    };

    const publish = async (scene: import('../../../lib/grid3d/scene').SeatedScene, rebuild: boolean) => {
      const runtime = await runtimePromise;
      if (dead) return;
      const zoom = opts.mapRef.current?.getZoom() ?? 16;
      setGrid3dDeckLayers(runtime.layersFor(scene, spinDeg, rebuild, zoom));
      clearSpin();
      if (!opts.spin || !scene.turbines.some((row) => row.bladeScale > 0)) return;
      spinTimer = window.setInterval(() => {
        spinDeg = (spinDeg + 3) % 360;
        void runtimePromise.then((mod) => {
          if (!dead) setGrid3dDeckLayers(mod.layersFor(scene, spinDeg, false, opts.mapRef.current?.getZoom() ?? 16));
        });
      }, 125);
    };

    const seat = async (snapshot: BundleResult | null = loaded, token = generation, pending = sourcesPending): Promise<boolean> => {
      const live = opts.mapRef.current;
      const runtime = await runtimePromise;
      if (dead || token !== generation || !live || !snapshot) return false;
      const zoom = live.getZoom();
      const detailNow = zoom >= GRID3D_DETAIL_MIN_ZOOM;
      setDetail(detailNow);
      if (!detailNow) {
        setLinesLive(false);
        await stop();
        setNote('Zoom to 13 for towers, wires, and plant models.');
        return false;
      }
      const terrain = (lng: number, lat: number) => sampleSeatingTerrain(live, lng, lat);
      const center = live.getCenter();
      const bboxKey = `${center.lng.toFixed(3)}:${center.lat.toFixed(3)}:${zoom.toFixed(1)}:${opts.plantsVisible}:${opts.transmissionVisible}`;
      const scene = runtime.seatBundle(snapshot.bundle, {
        bbox: groundBBox(center.lng, center.lat, zoom, 1, 1),
        bands: opts.bands,
        techOn: opts.techOn,
        plantsVisible: opts.plantsVisible,
        transmissionVisible: opts.transmissionVisible,
        eia: opts.plants,
      }, terrain, bboxKey, zoom);
      if (dead || token !== generation) return false;
      if (!scene.ready) {
        setLinesLive(false);
        setNote('Waiting for terrain tiles…');
        return false;
      }
      setLinesLive(scene.towers.length > 0 || scene.wires.length > 0);
      const exaggeration = live.getTerrain()?.exaggeration || 1;
      const pads: TerrainPad[] = [];
      for (const plant of scene.plants) {
        if (!plant.padRing || plant.gradeZ == null) continue;
        pads.push({
          id: `${plant.record.id}:${plant.role ?? 'pad'}:${plant.position[0].toFixed(5)}:${plant.position[1].toFixed(5)}`,
          ring: plant.padRing,
          elevationM: plant.gradeZ / exaggeration,
        });
      }
      for (const turbine of scene.turbines) {
        if (!turbine.padRing || turbine.gradeZ == null) continue;
        pads.push({ id: turbine.record.id, ring: turbine.padRing, elevationM: turbine.gradeZ / exaggeration });
      }
      const rev = setTerrainPadGroup('grid3d', pads);
      if (rev !== padRev) {
        padRev = rev;
        reloadGradedTerrain(live);
      }
      const seatWindow = window as Window & { __grid3dSeat?: unknown };
      seatWindow.__grid3dSeat = {
        plants: scene.plants.map((plant) => ({
          id: plant.record.id,
          title: plant.record.title,
          lng: plant.position[0],
          lat: plant.position[1],
          z: plant.position[2],
          gradeZ: plant.gradeZ ?? null,
          floorZ: plant.floorZ ?? null,
          skirtBottom: plant.skirtBottom ?? null,
        })),
        turbines: scene.turbines.filter((turbine) => turbine.base).slice(0, 12).map((turbine) => ({
          id: turbine.record.id,
          title: turbine.record.title,
          lng: turbine.base?.[0] ?? null,
          lat: turbine.base?.[1] ?? null,
          z: turbine.base?.[2] ?? null,
          ground: turbine.base ? terrain(turbine.base[0], turbine.base[1]) : null,
          gradeZ: turbine.gradeZ ?? null,
          skirtBottom: turbine.skirtBottom ?? null,
        })),
        skirts: scene.skirts.length,
        pads: pads.length,
        structures: scene.plants.map((plant) => ({
          id: plant.record.id,
          role: plant.role ?? null,
          model: plant.model,
          title: plant.record.title,
          lng: plant.position[0],
          lat: plant.position[1],
          z: plant.position[2],
          ground: terrain(plant.position[0], plant.position[1]),
        })),
      };
      syncFallbackLines(live, opts.transmissionVisible ? scene.coveredPaths : [], opts.transmissionVisible);
      seatBuildingsUnderLines(live);
      if (scene.key !== lastKey) {
        runtime.syncDrape(live, scene);
        lastKey = scene.key;
        await publish(scene, true);
      }
      if (dead || token !== generation) return false;
      const empty = scene.towers.length + scene.wires.length + scene.turbines.length + scene.solar.length + scene.plants.length === 0;
      if (pending && empty) setNote('Loading 3D grid tiles…');
      else if (snapshot.errors.length && empty) setNote('3D grid tiles are not available for this view. The flat lines stay.');
      else if (snapshot.errors.length) setNote('Some asset sources did not respond.');
      else setNote('');
      return true;
    };

    const fetchAndSeat = async () => {
      const live = opts.mapRef.current;
      const runtime = await runtimePromise;
      if (dead || !live) return;
      if (live.getZoom() < GRID3D_DETAIL_MIN_ZOOM) {
        setDetail(false);
        setLinesLive(false);
        await stop();
        setNote('Zoom to 13 for towers, wires, and plant models.');
        return;
      }
      setDetail(true);
      if (!opts.plantsVisible && !opts.transmissionVisible) {
        await stop();
        setNote('');
        return;
      }
      const canvas = live.getCanvas();
      const center = live.getCenter();
      const bbox = groundBBox(center.lng, center.lat, live.getZoom(), canvas.clientWidth, canvas.clientHeight);
      const boxKey = `${bbox.west.toFixed(2)}:${bbox.south.toFixed(2)}:${bbox.east.toFixed(2)}:${bbox.north.toFixed(2)}`;
      if (boxKey === inflightBox || boxKey === coveredBox) {
        awaitingTerrain = true;
        void seat();
        return;
      }
      abort?.abort();
      inflightBox = boxKey;
      abort = new AbortController();
      const signal = abort.signal;
      generation += 1;
      sourcesPending = true;
      setNote('Loading 3D grid tiles…');
      try {
        await runtime.loadBundle({
          bbox,
          bands: opts.bands,
          techOn: opts.techOn,
          plantsVisible: opts.plantsVisible,
          transmissionVisible: opts.transmissionVisible,
          eia: opts.plants,
          signal,
        }, (bundle, errors, pending) => {
          if (dead || signal.aborted) return;
          const snapshot: BundleResult = {
            bundle: {
              assembled: {
                towers: bundle.assembled.towers.slice(),
                spans: bundle.assembled.spans.slice(),
                plants: bundle.assembled.plants.slice(),
              },
              turbines: bundle.turbines.slice(),
              solar: bundle.solar.slice(),
            },
            errors: errors.slice(),
          };
          const token = ++generation;
          loaded = snapshot;
          sourcesPending = pending;
          void seat(snapshot, token, pending);
        });
      } catch (err) {
        if (dead || signal.aborted) return;
        console.warn('[grid3d]', err);
        setNote('3D grid tiles are not available for this view. The flat lines stay.');
      } finally {
        if (!signal.aborted) coveredBox = boxKey;
        if (inflightBox === boxKey) inflightBox = null;
      }
    };

    const scheduleFetch = () => {
      awaitingTerrain = true;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => { void fetchAndSeat(); }, 400);
    };
    const retrySeat = () => {
      if (!awaitingTerrain) return;
      void seat().then((ready) => {
        if (ready && !sourcesPending) awaitingTerrain = false;
      });
    };
    const onIdle = () => retrySeat();

    void fetchAndSeat();
    map.on('moveend', scheduleFetch);
    map.on('idle', onIdle);
    // Tile loads do not always emit another idle after the fetch resolves.
    terrainTimer = window.setInterval(retrySeat, 700);

    return () => {
      dead = true;
      window.clearTimeout(timer);
      window.clearInterval(terrainTimer);
      clearSpin();
      abort?.abort();
      map.off('moveend', scheduleFetch);
      map.off('idle', onIdle);
      void runtimePromise.then((runtime) => {
        runtime.resetLayers();
        const live = opts.mapRef.current;
        if (live) {
          runtime.clearDrape(live);
          syncFallbackLines(live, [], false);
        }
      });
      setGrid3dDeckLayers([]);
      clearGridRecords();
      setTerrainPadGroup('grid3d', []);
      reloadGradedTerrain(map);
    };
    // The idle listener is removed by the effect cleanup via the same map instance.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    opts.enabled,
    opts.ready,
    opts.mapRef,
    opts.plants,
    opts.techOn,
    opts.bands,
    opts.plantsVisible,
    opts.transmissionVisible,
    opts.spin,
  ]);

  return { detail: opts.enabled && detail, note: opts.enabled ? note : '', linesLive: opts.enabled && linesLive };
}
