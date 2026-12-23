import { useEffect, useState, type RefObject } from 'react';
import type { FeatureCollection, Point } from 'geojson';
import type { Map } from 'maplibre-gl';
import type { Layer } from '@deck.gl/core';
import { isCameraMoving } from '../../../lib/map/cameraMotion';
import { perfMark } from '../../../lib/map/perf';
import { sampleRenderedTile, sampleSeatingTerrain, subscribeTerrainRevision, terrainRevision, watchTerrainLoads } from '../../../lib/terrain/drawnElevation';
import { groundBBox, type LngLat } from '../../../lib/grid3d/geo';
import { detailFade, GRID3D_DETAIL_MIN_ZOOM } from '../../../lib/grid3d/lod';
import { clearGridRecords } from '../../../lib/grid3d/records';
import { setGrid3dDeckLayers } from './bridge';
import { reloadGradedTerrain, setTerrainPadGroup, type TerrainPad } from '../../../lib/terrain/gradeDem';
import { syncFallbackLines } from '../../../lib/grid3d/lineMask';
import { hifldFallbackLayers, hifldFallbackPaths } from '../../../lib/grid3d/fallbackLines';
import { voltageShownAtZoom } from '../../../lib/grid3d/styleAdapter';
import { voltageAllowed } from '../../../lib/grid3d/voltage';
import { seatBuildingsUnderLines } from '../../../lib/terrain/mode3d';
import { setModeledNightLights } from '../../../lib/terrain/nightPointLayer';
import { plantSiteLights } from '../../../lib/terrain/modeledLights';
import type { PlantPalette } from '../../../lib/grid3d/deckLayers';
import { subscribeLighting } from '../../../lib/terrain/lighting';

type Runtime = typeof import('../../../lib/grid3d/runtime');
type BundleResult = Awaited<ReturnType<Runtime['loadBundle']>>;

export type Grid3dStatus = { detail: boolean; note: string; linesLive: boolean };

/**
 * Loads towers, conductors, and plant kits whenever 3D is on. Analysis uses a
 * matte palette; the day roof specular stays the shared plant material.
 * 2D never imports the model code. Deck layers go through the bridge in this
 * folder; usePlantColumns appends them to the overlay.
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
  palette?: PlantPalette;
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
      setModeledNightLights('plant', []);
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
    let lastScene: import('../../../lib/grid3d/scene').SeatedScene | null = null;
    let awaitingTerrain = true;
    let generation = 0;
    let sourcesPending = false;
    let inflightBox: string | null = null;
    let coveredBox: string | null = null;
    let coveredPaths: LngLat[][] = [];
    let extra: Layer[] = [];
    let fallbackKey = '';
    let seatedBucket = '';
    let seatedFade = -1;
    const runtimePromise: Promise<Runtime> = import('../../../lib/grid3d/runtime');

    const readHifld = (live: Map) => {
      // isStyleLoaded stays false while any source still has a tile in flight,
      // including layers that never finish. The power source can already be queried.
      if (!live.getSource('tpl-power-tiles')) return [];
      let raw: ReturnType<Map['querySourceFeatures']> = [];
      try { raw = live.querySourceFeatures('tpl-power-tiles', { sourceLayer: 'transmission' }); }
      catch { return []; }
      const seen = new Set<string>();
      const lines: { coords: LngLat[]; voltageKv: number | null }[] = [];
      for (const feature of raw) {
        const geom = feature.geometry;
        if (!geom) continue;
        const parts = geom.type === 'LineString'
          ? [geom.coordinates as number[][]]
          : geom.type === 'MultiLineString'
            ? geom.coordinates as number[][][]
            : [];
        const kv = Number(feature.properties?.VOLTAGE);
        const voltageKv = Number.isFinite(kv) && kv > 0 ? kv : null;
        const id = String(feature.properties?.ID ?? feature.id ?? '');
        for (const part of parts) {
          const coords = part.map((pair) => [pair[0], pair[1]] as LngLat);
          if (coords.length < 2) continue;
          const key = `${id}:${coords[0][0].toFixed(4)}:${coords[0][1].toFixed(4)}:${coords[coords.length - 1][0].toFixed(4)}`;
          if (seen.has(key)) continue;
          seen.add(key);
          lines.push({ coords, voltageKv });
        }
      }
      return lines;
    };

    const viewBucket = (live: Map) => {
      const center = live.getCenter();
      const zoom = live.getZoom();
      const exaggeration = live.getTerrain()?.exaggeration || 1;
      return `${center.lng.toFixed(2)}:${center.lat.toFixed(2)}:${zoom.toFixed(0)}:${exaggeration.toFixed(2)}:${terrainRevision()}`;
    };

    const refreshFallback = (live: Map): number => {
      try { syncFallbackLines(live, [], false); } catch { return 0; }
      if (!opts.transmissionVisible) {
        extra = [];
        fallbackKey = '';
        return 0;
      }
      if (!live.getSource('tpl-power-tiles')) return 0;
      const exaggeration = live.getTerrain()?.exaggeration || 1;
      const zoom = live.getZoom();
      // Modeled spans cover their own corridor. An HIFLD piece with no OSM
      // towers, such as the gap north of the Longmont lattice toward Harvard,
      // stays as a voltage-colored chord so the line does not vanish.
      const lines = readHifld(live).filter((line) =>
        voltageShownAtZoom(line.voltageKv, zoom) && voltageAllowed(line.voltageKv, opts.bands));
      // An empty read is usually the tiles still arriving. Do not cache that miss.
      if (!lines.length) {
        extra = [];
        fallbackKey = '';
        return 0;
      }
      const key = `${viewBucket(live)}|${coveredPaths.length}|${lines.length}|${opts.bands ? Object.keys(opts.bands).filter((id) => opts.bands?.[id]).join(',') : '*'}`;
      if (key === fallbackKey) return extra.length ? 1 : 0;
      const started = performance.now();
      const terrain = (lng: number, lat: number) => {
        const drawn = sampleRenderedTile(live, lng, lat);
        if (drawn == null) return null;
        return drawn / exaggeration;
      };
      const covered = zoom >= GRID3D_DETAIL_MIN_ZOOM ? coveredPaths : [];
      const paths = hifldFallbackPaths(lines, covered, terrain, exaggeration);
      extra = hifldFallbackLayers(paths);
      fallbackKey = key;
      perfMark('hifld-drape', performance.now() - started, `lines=${lines.length} paths=${paths.length}`);
      return paths.length;
    };

    const publishFallback = (live: Map) => {
      const before = fallbackKey;
      const beforeCount = extra.length;
      refreshFallback(live);
      if (fallbackKey === before && extra.length === beforeCount) return;
      if (lastScene) void publish(lastScene, false);
      else setGrid3dDeckLayers(extra);
    };

    const clearSpin = () => {
      if (spinTimer) window.clearInterval(spinTimer);
      spinTimer = 0;
    };

    const stop = async () => {
      clearSpin();
      const runtime = await runtimePromise;
      if (dead) return;
      runtime.resetLayers();
      extra = [];
      coveredPaths = [];
      setGrid3dDeckLayers([]);
      clearGridRecords();
      setModeledNightLights('plant', []);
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
      setGrid3dDeckLayers([...runtime.layersFor(scene, spinDeg, rebuild, zoom, opts.palette ?? 'analysis'), ...extra]);
      clearSpin();
      if (!opts.spin || !scene.turbines.some((row) => row.bladeScale > 0)) return;
      spinTimer = window.setInterval(() => {
        spinDeg = (spinDeg + 3) % 360;
        void runtimePromise.then((mod) => {
          if (!dead) setGrid3dDeckLayers([...mod.layersFor(scene, spinDeg, false, opts.mapRef.current?.getZoom() ?? 16, opts.palette ?? 'analysis'), ...extra]);
        });
      }, 125);
    };

    const seat = async (snapshot: BundleResult | null = loaded, token = generation, pending = sourcesPending): Promise<boolean> => {
      const live = opts.mapRef.current;
      const runtime = await runtimePromise;
      if (dead || token !== generation || !live || isCameraMoving()) return false;
      const bucket = viewBucket(live);
      if (snapshot && lastScene?.ready && bucket === seatedBucket) {
        const fade = detailFade(live.getZoom());
        const before = fallbackKey;
        refreshFallback(live);
        if (Math.abs(fade - seatedFade) > 0.01 || fallbackKey !== before) {
          seatedFade = fade;
          await publish(lastScene, false);
        }
        return true;
      }
      if (!snapshot) {
        if (live.getZoom() < GRID3D_DETAIL_MIN_ZOOM) {
          coveredPaths = [];
          const count = refreshFallback(live);
          setLinesLive(false);
          setDetail(false);
          setGrid3dDeckLayers(extra);
          seatBuildingsUnderLines(live);
          return count > 0;
        }
        return false;
      }
      const zoom = live.getZoom();
      const detailNow = zoom >= GRID3D_DETAIL_MIN_ZOOM;
      setDetail(detailNow);
      if (!detailNow) {
        coveredPaths = [];
        const count = refreshFallback(live);
        setLinesLive(false);
        runtime.resetLayers();
        setGrid3dDeckLayers(extra);
        seatBuildingsUnderLines(live);
        setNote(count > 0 ? 'Zoom to 11 for towers and catenary wires.' : 'Zoom to 11 for towers, wires, and plant models.');
        return count > 0;
      }
      const seatStarted = performance.now();
      // Seat on the mesh the camera is looking at. The own-tile sample is null
      // wherever a parent tile is still standing in, and that dropped spans.
      const terrain = (lng: number, lat: number) => sampleSeatingTerrain(live, lng, lat);
      const center = live.getCenter();
      const bboxKey = `${center.lng.toFixed(3)}:${center.lat.toFixed(3)}:${zoom.toFixed(1)}:${opts.plantsVisible}:${opts.transmissionVisible}`;
      const canvas = live.getCanvas();
      const scene = runtime.seatBundle(snapshot.bundle, {
        bbox: groundBBox(center.lng, center.lat, zoom, canvas?.clientWidth || 0, canvas?.clientHeight || 0, live.getPitch()),
        bands: opts.bands,
        techOn: opts.techOn,
        plantsVisible: opts.plantsVisible,
        transmissionVisible: opts.transmissionVisible,
        eia: opts.plants,
      }, terrain, bboxKey, zoom);
      if (dead || token !== generation) return false;
      const drawn = scene.towers.length + scene.wires.length + scene.plants.length + scene.turbines.length;
      if (!scene.ready && drawn === 0) {
        let meshDrawn = false;
        try {
          const elev = live.queryTerrainElevation?.([center.lng, center.lat]);
          meshDrawn = typeof elev === 'number' && Number.isFinite(elev);
        } catch { /* terrain still settling */ }
        const held = lastScene && (lastScene.towers.length + lastScene.wires.length + lastScene.plants.length) > 0;
        if (held && meshDrawn) {
          setNote('');
          return false;
        }
        coveredPaths = [];
        const count = refreshFallback(live);
        setLinesLive(false);
        setGrid3dDeckLayers(extra);
        try { seatBuildingsUnderLines(live); } catch { /* style still loading */ }
        const centerSeated = terrain(center.lng, center.lat) != null || meshDrawn;
        setNote(count > 0 || centerSeated ? '' : 'Waiting for terrain tiles…');
        return false;
      }
      coveredPaths = scene.coveredPaths;
      seatedBucket = bucket;
      seatedFade = detailFade(zoom);
      perfMark('grid-seat', performance.now() - seatStarted, `towers=${scene.towers.length} wires=${scene.wires.length}`);
      const fallbackCount = refreshFallback(live);
      // Wires and the flat fallback are not structures. The voltage stroke stays until a tower is drawn.
      setLinesLive(scene.towers.length > 0);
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
        towers: scene.towers.length,
        wires: scene.wires.length,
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
      seatBuildingsUnderLines(live);
      setModeledNightLights('plant', opts.plantsVisible ? plantSiteLights(
        scene.plants.map((plant) => ({
          lng: plant.position[0],
          lat: plant.position[1],
          model: plant.model,
          scaleZ: plant.scale[2],
        })),
        scene.footprints.flatMap((foot) => foot.rings),
      ) : []);
      lastScene = scene;
      if (scene.key !== lastKey) {
        runtime.syncDrape(live, scene);
        lastKey = scene.key;
        await publish(scene, true);
      }
      if (dead || token !== generation) return false;
      const empty = scene.towers.length + scene.wires.length + scene.turbines.length + scene.solar.length + scene.plants.length === 0;
      if (!scene.ready && scene.towers.length + scene.wires.length === 0) setNote('');
      else if (pending && empty) setNote('');
      else if (snapshot.errors.length && empty) setNote('3D grid tiles are not available for this view. The flat lines stay.');
      else if (snapshot.errors.length) setNote('Some asset sources did not respond.');
      else setNote('');
      return scene.ready;
    };

    const fetchAndSeat = async () => {
      const live = opts.mapRef.current;
      const runtime = await runtimePromise;
      if (dead || !live || isCameraMoving()) return;
      if (live.getZoom() < GRID3D_DETAIL_MIN_ZOOM) {
        setDetail(false);
        coveredPaths = [];
        const count = refreshFallback(live);
        setLinesLive(false);
        runtime.resetLayers();
        setGrid3dDeckLayers(extra);
        seatBuildingsUnderLines(live);
        setNote(count > 0 ? 'Zoom to 11 for towers and catenary wires.' : 'Zoom to 11 for towers, wires, and plant models.');
        awaitingTerrain = count === 0;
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
      const bbox = groundBBox(center.lng, center.lat, live.getZoom(), canvas.clientWidth, canvas.clientHeight, live.getPitch());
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
      const stuck = window.setTimeout(() => {
        if (!signal.aborted) setNote((prev) => (prev.startsWith('Loading 3D') ? '' : prev));
      }, 6000);
      const alreadyDrawn = (lastScene?.towers.length ?? 0) + (lastScene?.wires.length ?? 0) > 0;
      if (!alreadyDrawn) setNote('Loading 3D grid tiles…');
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
        window.clearTimeout(stuck);
        if (!signal.aborted) {
          coveredBox = boxKey;
          setNote((prev) => (prev.startsWith('Loading 3D') ? '' : prev));
        }
        if (inflightBox === boxKey) inflightBox = null;
      }
    };

    const scheduleFetch = () => {
      awaitingTerrain = true;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => { void fetchAndSeat(); }, 400);
    };
    const retrySeat = () => {
      if (isCameraMoving()) return;
      const live = opts.mapRef.current;
      if (live) publishFallback(live);
      if (!awaitingTerrain) return;
      void seat().then((ready) => {
        if (ready && !sourcesPending) awaitingTerrain = false;
      });
    };
    const onIdle = () => retrySeat();
    const onPowerTiles = (event: { sourceId?: string }) => {
      if (event?.sourceId !== 'tpl-power-tiles') return;
      fallbackKey = '';
      const live = opts.mapRef.current;
      if (live) publishFallback(live);
    };

    watchTerrainLoads(map);
    const unsubTerrain = subscribeTerrainRevision(() => {
      awaitingTerrain = true;
      seatedBucket = '';
      fallbackKey = '';
      void seat();
    });
    const unsubLight = subscribeLighting(() => {
      const live = opts.mapRef.current;
      if (!live || !lastScene || dead) return;
      refreshFallback(live);
      void publish(lastScene, true);
    });

    void fetchAndSeat();
    map.on('moveend', scheduleFetch);
    map.on('idle', onIdle);
    map.on('sourcedata', onPowerTiles);
    // Tile loads do not always emit another idle after the fetch resolves.
    terrainTimer = window.setInterval(retrySeat, 700);

    return () => {
      dead = true;
      unsubTerrain();
      unsubLight();
      window.clearTimeout(timer);
      window.clearInterval(terrainTimer);
      clearSpin();
      abort?.abort();
      map.off('moveend', scheduleFetch);
      map.off('idle', onIdle);
      map.off('sourcedata', onPowerTiles);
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
      setModeledNightLights('plant', []);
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
    opts.palette,
  ]);

  return { detail: opts.enabled && detail, note: opts.enabled ? note : '', linesLive: opts.enabled && linesLive };
}
