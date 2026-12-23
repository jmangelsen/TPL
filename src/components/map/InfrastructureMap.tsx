import React, { useState, useEffect, useRef } from 'react';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { ExpressionSpecification, GeoJSONFeature, LayerSpecification, SourceSpecification } from 'maplibre-gl';
import { BASEMAP_STYLE, DC_DIAMOND_ID, ensureDiamondImage, installMissingStyleImages } from '../../lib/basemap';
import { loadMapData, type MapData } from '../../lib/mapData';
import { FilterPanel } from './FilterPanel';
import { MapContextMenu } from './MapContextMenu';
import { InfoCard, type InspectedFeature, type InspectedKind } from './InfoCard';
import { loadNationalSearchIndex } from '../../lib/searchIndex';
import { isAddressSuggestion } from '../../lib/geocode/types';
import { clearAddressPin, dropAddressPin } from './search/addressPin';
import { TX_BAND_DEFS, PLANT_CAPACITY_FILTER, PLANT_HALO_EXTRA, plantLayerPaint, plantRadius, substationFillRadius, substationGlowRadius, substationFillOpacity, substationGlowOpacity, substationFillFilter, substationGlowFilter, substationHitRadius, dcFillIconSize, dcHaloIconSize, dcFillOpacity, dcHaloOpacity, liftRoadNames, restyleBasemap } from '../../lib/gridTheme';
import { ensureFuelIcons, fuelIconExpression, PLANT_LABEL_FILTER, tierCoreOpacity, VOLTAGE_COLOR_EXPR, zoomFade } from '../../lib/gridStyle';
import { WATER_SOURCES, WATER_LAYERS, WATER_LAYER_IDS } from '../../lib/waterLayerConfig';
import { buildPlantCard, buildSubstationCard, buildTransmissionCard, buildDataCenterCard, inspectWater } from '../../lib/cardModels';
import { enrichDataCenterCard } from '../../lib/dcProfile';
import { useGridRouting } from './useGridRouting';
import { tryInspectLive } from './live/inspectLive';
import { useLiveMapLayers } from './live/useLiveMapLayers';
import { loadGridGraph, tiesForPlant } from '../../lib/gridGraph';
import { OutageBanner } from './outage-banner/OutageBanner';
import { openOutageLinePopup, OUTAGE_LINE_LAYER_IDS, registerOutageLineLayers } from './outage-banner/outageLineLayers';
import { BasemapToggle } from './basemap/BasemapToggle';
import { readBasemap, syncImagery, USGS_IMAGERY_SOURCE, writeBasemap, type BasemapMode } from './basemap/imagery';
import { syncLongmontGround } from './basemap/groundCover';
import { cameraSun, subscribeLighting, getLighting, noteVisibleGround } from '../../lib/terrain/lighting';
import { nightFactor } from '../../lib/terrain/sun';
import { TerrainReadout, TerrainToggle } from './terrain/TerrainControl';
import { NorthReset, View3dToggle } from './terrain/View3dControl';
import { usePlantColumns, useTerrainCamera, useVoltageLift } from './terrain/useRelief';
import { useXrayScene } from '../../lib/map/xrayView';
import { TERRAIN_SOURCE_ID } from '../../lib/terrain/dem';
import { readHillshade, syncHillshade, writeHillshade } from '../../lib/terrain/hillshade';
import { columnFeature, pickPlantColumn } from '../../lib/terrain/plantColumns';
import { flyToFeature, isTerrainDrawing } from '../../lib/terrain/navigate';
import { syncDrapedSheets, syncMeshExaggeration, VIEW3D_MAX_PITCH } from '../../lib/terrain/mode3d';
import { measureVisibleGround } from '../../lib/map/visibleArea';
import { inspectClickAllowed } from '../../lib/map/inspectGesture';
import { contextMenuOpenedAt } from '../../lib/map/visualFilters';
import { inspectEcology } from '../../lib/ecology/click';
import { enrichEcology } from '../../lib/ecology/query';
import { scheduleWetlandOverlay } from '../../lib/ecology/overlay';
import { bindCameraUrl, launchView } from '../../lib/map/cameraLink';
import { isCameraMoving, subscribeCameraMotion } from '../../lib/map/cameraMotion';
import { flatLineStrength, flatLinesHidden } from '../../lib/grid3d/lod';
import { placeLinesLive, subscribePlaceLines } from '../../lib/places/localExtract';

const TerrainStudio = React.lazy(() => import('./terrain/TerrainStudio'));
import { DockSkeleton, MapShortcuts } from './terrain/shortcuts';
import type { MapboxOverlay } from '@deck.gl/mapbox';
import { GridViewToggle, type GridView } from './grid3d/GridViewToggle';
import { useGrid3dAssets } from './grid3d/useGrid3dAssets';
import { ClashMarkers } from './clash/ClashMarkers';
import { gridRecordCard } from '../../lib/grid3d/cards';
import { GRID3D_MAP_LAYER_IDS } from '../../lib/grid3d/ids';
import { pickGrid3dHit } from '../../lib/grid3d/pick';
import { nearestTransmission } from '../../lib/grid3d/nearestLine';
import { lookupGridRecord } from '../../lib/grid3d/records';
// DC3D HOOK — free-tier campus models. Code lives in src/lib/dc3d and src/components/map/dc3d.
import { useDc3dCampuses } from './dc3d/useDc3dCampuses';

const mapboxgl = maplibregl;

export type LayerVisibility = {
  plants: boolean;
  transmission: boolean;
  substations: boolean;
  dataCenters: boolean;
  water: boolean;
};

export type TechFilter = Record<string, boolean>;
export type TxBandFilter = Record<string, boolean>;

export const InfrastructureMap = () => {
  const mapContainer = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const [mapLoaded, setMapLoaded] = useState(false);
  const [mapData, setMapData] = useState<MapData | null>(null);

  const [techVisibility, setTechVisibility] = useState<Record<string, boolean>>({ Solar: true, Wind: true, Nuclear: true, 'Natural Gas': true, Hydro: true, Coal: true, Storage: true, Oil: true, Geothermal: true, Biomass: true, Other: true });
  const [txBands, setTxBands] = useState<Record<string, boolean>>(Object.fromEntries(TX_BAND_DEFS.map(b => [b.id, true])));
  const [plantsVisible, setPlantsVisible] = useState(true);
  const [transmissionVisible, setTransmissionVisible] = useState(true);
  const [dcsVisible, setDcsVisible] = useState(true);
  const [substationsVisible, setSubstationsVisible] = useState(true);
  const [waterVisible, setWaterVisible] = useState(true);
  const [inspected, setInspected] = useState<InspectedFeature | null>(null);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !inspected?.pinned || !inspected.lngLat) return;
    const sync = () => {
      const point = map.project(inspected.lngLat);
      setInspected((prev) => {
        if (!prev || prev.id !== inspected.id) return prev;
        if (prev.screenPoint && Math.abs(prev.screenPoint.x - point.x) < 0.5 && Math.abs(prev.screenPoint.y - point.y) < 0.5) return prev;
        return { ...prev, screenPoint: { x: point.x, y: point.y } };
      });
    };
    map.on('move', sync);
    return () => { map.off('move', sync); };
  }, [inspected?.id, inspected?.pinned, inspected?.lngLat?.[0], inspected?.lngLat?.[1]]);
  const [selection, setSelection] = useState<
    | { type: 'transmission' | 'substation'; props: any; lngLat?: [number, number] }
    | { type: 'plant'; props: any; lngLat?: [number, number] }
    | null
  >(null);
  const waterReq = useRef(0);
  const dcReq = useRef(0);
  const [layersAdded, setLayersAdded] = useState(false);
  const [basemap, setBasemap] = useState<BasemapMode>(readBasemap);
  const [hillshade, setHillshade] = useState(readHillshade);
  const [launch] = useState(() => launchView(window.location.href, {
    lon: -98.5795, lat: 39.8283, zoom: 4, pitch: 0, bearing: 0,
  }));
  const [mode3d, setMode3d] = useState(launch.pitched);
  const [placeLines, setPlaceLines] = useState(false);
  const [analysisColumns, setAnalysisColumns] = useState(false);
  const mode3dRef = useRef(launch.pitched);
  mode3dRef.current = mode3d;
  const [gridView, setGridView] = useState<GridView>(launch.realistic ? 'realistic' : 'analysis');
  const [weatherOn, setWeatherOn] = useState(launch.realistic);
  const gridViewRef = useRef<GridView>(launch.realistic ? 'realistic' : 'analysis');
  gridViewRef.current = gridView;
  const [spinBlades, setSpinBlades] = useState(true);
  const deckRef = useRef<MapboxOverlay | null>(null);
  // GRID3D HOOK — realistic towers, wires, and plant models. 2D does not load them.
  const grid3d = useGrid3dAssets({
    mapRef,
    ready: mapLoaded && layersAdded,
    enabled: mode3d,
    plants: mapData?.plants ?? null,
    techOn: techVisibility,
    bands: txBands,
    plantsVisible,
    palette: gridView,
    transmissionVisible,
    spin: spinBlades,
  });
  const [cameraMoving, setCameraMovingState] = useState(false);
  const [viewZoom, setViewZoom] = useState(launch.view.zoom);
  const [mapError, setMapError] = useState<string | null>(null);
  const [mapSize, setMapSize] = useState({ width: 0, height: 0 });

  const nearestPointFeature = (features: GeoJSONFeature[], point: { x: number; y: number }, map: maplibregl.Map) => {
    let best = features[0];
    let bestD = Infinity;
    for (const f of features) {
      if (f.geometry?.type !== 'Point') return features[0];
      const [lng, lat] = f.geometry.coordinates as [number, number];
      const p = map.project([lng, lat]);
      const d = Math.hypot(p.x - point.x, p.y - point.y);
      if (d < bestD) {
        bestD = d;
        best = f;
      }
    }
    return best;
  };

  const setupHandlers = (map: maplibregl.Map, layerId: string, kind: InspectedKind) => {
    map.on('mousemove', layerId, (e) => {
      const box: [[number, number], [number, number]] = [[e.point.x - 2, e.point.y - 2], [e.point.x + 2, e.point.y + 2]];
      const queried = map.queryRenderedFeatures(box, { layers: [layerId] });
      const f = nearestPointFeature(queried.length ? queried : (e.features || []), e.point, map);
      if (!f) return;
      map.getCanvas().style.cursor = 'pointer';
      setInspected((prev) => (prev?.pinned ? prev : buildInspectedFromFeature(kind, f, map, false, e.lngLat)));
    });
    map.on('mouseleave', layerId, () => {
      map.getCanvas().style.cursor = '';
      setInspected((prev) => (prev?.pinned ? prev : null));
    });
  };

  useEffect(() => subscribeCameraMotion(() => setCameraMovingState(isCameraMoving())), []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded) return;
    const sync = () => setViewZoom(map.getZoom());
    sync();
    map.on('moveend', sync);
    return () => { map.off('moveend', sync); };
  }, [mapLoaded]);

  useEffect(() => {
    const el = mapContainer.current;
    if (!el) return;

    const updateSize = () => {
      setMapSize({
        width: el.clientWidth,
        height: el.clientHeight
      });
    };

    updateSize();

    const ro = new ResizeObserver(updateSize);
    ro.observe(el);

    return () => ro.disconnect();
  }, []);

  function buildInspectedFromFeature(
    kind: InspectedKind,
    f: GeoJSONFeature,
    map: maplibregl.Map,
    pinned = false,
    clickLngLat?: maplibregl.LngLat
  ): InspectedFeature {
    const props = f.properties || {};

    let lngLat: [number, number] = [0, 0];
    if (f.geometry.type === 'Point') {
      lngLat = f.geometry.coordinates as [number, number];
    } else if (clickLngLat) {
      lngLat = [clickLngLat.lng, clickLngLat.lat];
    }

    const projected = map.project(lngLat);
    const base = { lngLat, screenPoint: { x: projected.x, y: projected.y }, pinned };
    if (kind === 'plant') {
      // OGW-style "nearby plants" list: other plants drawn within ~28 px of this one
      let nearby: any[] = [];
      try {
        const pt = map.project(lngLat);
        const nearbyLayer = map.getLayer('plants-hit') ? 'plants-hit' : 'plants-fill';
        nearby = map.queryRenderedFeatures([[pt.x - 28, pt.y - 28], [pt.x + 28, pt.y + 28]], { layers: [nearbyLayer] })
          .map(q => q.properties).filter((q, i, arr) => arr.findIndex(o => o.id === q.id) === i)
          .sort((x: any, y: any) => (Number(y.capacityMW) || 0) - (Number(x.capacityMW) || 0));
      } catch { /* layer missing */ }
      return buildPlantCard(props, base, nearby);
    }
    if (kind === 'dataCenter') return buildDataCenterCard(props, base);
    if (kind === 'substation') return buildSubstationCard(props, base);
    if (kind === 'transmission') return buildTransmissionCard(props, base);
    return { kind, id: String(props.id), title: props.name || 'Asset', metrics: [], ...base };
  }

  const technologyColors: Record<string, string> = {
    Solar: '#F59E0B',
    Wind: '#06B6D4',
    Nuclear: '#10B981',
    'Natural Gas': '#8B5CF6',
    Hydro: '#0EA5E9',
    Coal: '#6B7280',
    Storage: '#EC4899',
    Other: '#9CA3AF',
  };

  const techColorExpr = [
    'match', ['get', 'technology'],
    'Solar', technologyColors['Solar'],
    'Wind', technologyColors['Wind'],
    'Nuclear', technologyColors['Nuclear'],
    'Gas', technologyColors['Gas'],
    'Hydro', technologyColors['Hydro'],
    'Coal', technologyColors['Coal'],
    'Oil', technologyColors['Oil'],
    'Geothermal', technologyColors['Geothermal'],
    'Biomass', technologyColors['Biomass'],
    'Storage', technologyColors['Storage'],
    technologyColors['Other']
  ];

  const dcColorExpr: any = '#7DF3FF';

const txColorExpr = (): ExpressionSpecification => [
  'case',
  ['>=', ['coalesce', ['to-number', ['get', 'VOLTAGE']], 0], 345], '#FFFFFF',
  ['>=', ['coalesce', ['to-number', ['get', 'VOLTAGE']], 0], 230], '#A78BFA',
  ['>=', ['coalesce', ['to-number', ['get', 'VOLTAGE']], 0], 115], '#7C6FCD',
  ['>=', ['coalesce', ['to-number', ['get', 'VOLTAGE']], 0], 60], '#5B8FD8',
  '#555577'
];

  useEffect(() => {
    if (!mapContainer.current || mapRef.current) return;

    const map = new mapboxgl.Map({
      container: mapContainer.current,
      style: BASEMAP_STYLE,
      center: [launch.view.lon, launch.view.lat],
      zoom: launch.view.zoom,
      pitch: launch.view.pitch,
      bearing: launch.view.bearing,
      maxPitch: launch.pitched ? VIEW3D_MAX_PITCH : 0,
      dragRotate: false,
      touchPitch: true,
      // Opaque canvas. Terrain tile seams otherwise show the cream page through the mesh.
      canvasContextAttributes: { antialias: true, alpha: false },
      fadeDuration: 0,
      // A skirt is the vertical cliff between a near tile and a coarser far tile.
      terrainSkirtLength: 'none',
      pixelRatio: Math.min(2, window.devicePixelRatio || 1),
      maxTileCacheSize: 480,
    });
    installMissingStyleImages(map);

    map.on('error', (event: any) => {
      // Ocean/empty tiles of the static power tileset don't exist; the dev server answers with HTML. Not fatal.
      if (event?.sourceId === TERRAIN_SOURCE_ID || event?.sourceId === 'tpl-slope-face' || /terrarium|elevation-tiles|signal timed out|aborted due to timeout/i.test(String(event?.error?.message || ''))) {
        console.warn('[terrain] DEM tile failed:', event?.error?.message || event?.sourceId);
        return;
      }
      if (event?.sourceId === 'tpl-power-tiles' || event?.sourceId === USGS_IMAGERY_SOURCE || String(event?.error?.message || '').includes('/tiles/power/')) return;
      const message = event.error?.message || 'Basemap failed to load';
      if (/exaggeration/i.test(message) && /minimum/i.test(message)) {
        try { syncMeshExaggeration(map, true); } catch { /* terrain still settling */ }
        setMapError(null);
        return;
      }
      setMapError(message);
    });

    map.on('load', () => {
      restyleBasemap(map);
      map.resize();
      setMapError(null);
      setMapLoaded(true);
      (window as Window & { __tplMap?: maplibregl.Map }).__tplMap = map;

      console.log('known-good-line source?', !!map.getSource('known-good-line'));
      console.log('known-good-line-layer?', !!map.getLayer('known-good-line-layer'));
      console.log('tx-debug-line?', !!map.getLayer('tx-debug-line'));



      // Plants, data centers, and substations first. Diamonds use a wider pad so a tap lands on the pin.
      // A live feature wins a click that also hits the plant-attached line highlight.
      // The outage-banner line tooltip is next, then ordinary transmission lines, then any other live feature, then water.
      const sampleGround = () => {
        try { noteVisibleGround(measureVisibleGround(map)); } catch { /* map not ready */ }
        try { scheduleWetlandOverlay(map); } catch { /* overlay is optional */ }
      };
      map.on('moveend', sampleGround);
      sampleGround();

      map.on('click', (e) => {
        if (isTerrainDrawing(map)) return;
        const native = e.originalEvent;
        if (!inspectClickAllowed({
          button: native?.button,
          ctrlKey: native?.ctrlKey,
          metaKey: native?.metaKey,
          altKey: native?.altKey,
          contextMenuAt: contextMenuOpenedAt(),
          now: Date.now(),
        })) return;
        const order: [string[], InspectedKind, number][] = [
          [['plants-hit', 'plants-fill', 'plants-labels'], 'plant', 4],
          [['data-centers-fill', 'data-centers-halo'], 'dataCenter', 18],
          [['substations-hit', 'substations-fill'], 'substation', 4],
        ];
        const pad = 4;
        const box: [[number, number], [number, number]] = [[e.point.x - pad, e.point.y - pad], [e.point.x + pad, e.point.y + pad]];
        const take = (kind: InspectedKind, f: GeoJSONFeature) => {
          waterReq.current++;
          const lngLat: [number, number] = f.geometry.type === 'Point' ? (f.geometry as any).coordinates : [e.lngLat.lng, e.lngLat.lat];
          setSelection(kind === 'transmission' || kind === 'substation' || kind === 'plant'
            ? { type: kind, props: f.properties, lngLat }
            : null);
          const card = buildInspectedFromFeature(kind, f, map, true, e.lngLat);
          setInspected(card);
          if (kind !== 'transmission') flyToFeature(map, lngLat, 12);
          if (kind === 'dataCenter') {
            const token = ++dcReq.current;
            enrichDataCenterCard(f.properties || {}, { lngLat: card.lngLat, screenPoint: card.screenPoint, pinned: true }).then(next => {
              if (token !== dcReq.current) return;
              setInspected(prev => prev && prev.pinned && prev.kind === 'dataCenter' && prev.id === next.id
                ? { ...next, screenPoint: prev.screenPoint }
                : prev);
            });
          } else {
            dcReq.current++;
          }
        };
        if (mode3dRef.current) {
          // GRID3D HOOK — tower, wire, turbine, and plant-model clicks.
          const pitchPad = map.getPitch() > 35 ? 16 : 12;
          const hit = pickGrid3dHit(deckRef.current, e.point.x, e.point.y, pitchPad);
          const drapedIds = GRID3D_MAP_LAYER_IDS.filter((id) => map.getLayer(id));
          const draped = !hit?.record && drapedIds.length ? map.queryRenderedFeatures(box, { layers: drapedIds }) : [];
          const record = hit?.record || lookupGridRecord(String(draped[0]?.properties?.gid || ''));
          const lineHit = record?.kind === 'wire' || /hifld|conductor|wire/.test(hit?.layerId || '');
          if (lineHit) {
            const line = nearestTransmission(map, e.lngLat.lng, e.lngLat.lat);
            if (line) {
              take('transmission', line as GeoJSONFeature);
              return;
            }
          }
          if (record) {
            waterReq.current++;
            dcReq.current++;
            setSelection(null);
            setInspected(gridRecordCard(record, { x: e.point.x, y: e.point.y }));
            return;
          }
        }
        if (mode3dRef.current && gridViewRef.current === 'analysis') {
          const picked = pickPlantColumn(deckRef.current, e.point.x, e.point.y);
          if (picked) {
            take('plant', columnFeature(picked) as GeoJSONFeature);
            return;
          }
        }
        for (const [ids, kind, hitPad] of order) {
          const layers = ids.filter(id => map.getLayer(id) && map.getLayoutProperty(id, 'visibility') !== 'none');
          if (!layers.length) continue;
          const hitBox: [[number, number], [number, number]] = hitPad === pad
            ? box
            : [[e.point.x - hitPad, e.point.y - hitPad], [e.point.x + hitPad, e.point.y + hitPad]];
          const fs = map.queryRenderedFeatures(hitBox, { layers });
          if (!fs.length) continue;
          const pointLike = fs.every((f) => f.geometry?.type === 'Point');
          take(kind, pointLike ? nearestPointFeature(fs, e.point, map) : fs[0]);
          return;
        }
        const highlightIds = ['tx-highlighted', 'tx-highlighted-glow'].filter(id => map.getLayer(id) && map.getLayoutProperty(id, 'visibility') !== 'none');
        if (highlightIds.length && map.queryRenderedFeatures(box, { layers: highlightIds }).length) {
          const liveOverHighlight = tryInspectLive(map, e);
          if (liveOverHighlight) {
            waterReq.current++;
            dcReq.current++;
            setSelection(null);
            setInspected(liveOverHighlight);
            return;
          }
        }
        if (openOutageLinePopup(map, e)) {
          dcReq.current++;
          return;
        }
        const txPad = map.getPitch() > 35 ? 14 : 10;
        const txBox: [[number, number], [number, number]] = [[e.point.x - txPad, e.point.y - txPad], [e.point.x + txPad, e.point.y + txPad]];
        const txIds = TX_BAND_DEFS.flatMap(b => [`tx-${b.id}`, `tx-glow-${b.id}`]).filter(id => map.getLayer(id) && map.getLayoutProperty(id, 'visibility') !== 'none');
        if (txIds.length) {
          const txHits = map.queryRenderedFeatures(txBox, { layers: txIds });
          if (txHits.length) {
            take('transmission', txHits[0]);
            return;
          }
        }
        const nearLine = nearestTransmission(map, e.lngLat.lng, e.lngLat.lat, map.getPitch() > 35 ? 36 : 22);
        if (nearLine && mode3dRef.current) {
          take('transmission', nearLine as GeoJSONFeature);
          return;
        }
        const ecology = inspectEcology(map, deckRef.current, e.point.x, e.point.y, e.lngLat.lng, e.lngLat.lat);
        if (ecology) {
          const token = ++waterReq.current;
          dcReq.current++;
          setSelection(null);
          setInspected(ecology);
          const heldPitch = map.getPitch();
          const heldBearing = map.getBearing();
          if (heldPitch > 1) {
            const restore = () => {
              if (map.getPitch() > 1) return;
              try {
                map.setMaxPitch(VIEW3D_MAX_PITCH);
                map.jumpTo({ pitch: heldPitch, bearing: heldBearing });
              } catch { /* map already removed */ }
            };
            const timer = window.setInterval(restore, 160);
            window.setTimeout(() => window.clearInterval(timer), 1400);
          }
          const applyEnrich = (next: InspectedFeature) => {
            if (token !== waterReq.current) return;
            setInspected((prev) => prev && prev.kind === 'ecology'
              ? { ...next, id: prev.id, screenPoint: prev.screenPoint, pinned: true }
              : prev);
          };
          void (async () => {
            for (let attempt = 0; attempt < 6; attempt++) {
              if (token !== waterReq.current) return;
              try {
                const next = await enrichEcology(ecology);
                applyEnrich(next);
                if (!next.properties?.needsRetry) return;
              } catch { /* the next attempt replaces a miss */ }
              await new Promise((resolve) => window.setTimeout(resolve, 2500));
            }
          })();
          return;
        }
        const deckHit = deckRef.current?.pickObject?.({ x: e.point.x, y: e.point.y, radius: 4 });
        const deckLayer = String(deckHit?.layer?.id || '');
        if (deckHit && /building|mass|tower|conductor|lattice|monopole|h-frame|plant|substation/.test(deckLayer)) {
          waterReq.current++;
          dcReq.current++;
          setSelection(null);
          setInspected(null);
          return;
        }
        const liveHit = tryInspectLive(map, e);
        if (liveHit) {
          waterReq.current++;
          dcReq.current++;
          setSelection(null);
          setInspected(liveHit);
          return;
        }
        const waterPad = 4;
        const waterBox: [[number, number], [number, number]] = [[e.point.x - waterPad, e.point.y - waterPad], [e.point.x + waterPad, e.point.y + waterPad]];
        const waterIds = ['water-lakes-fill', 'water-rivers-hit'].filter(id => map.getLayer(id) && map.getLayoutProperty(id, 'visibility') !== 'none');
        if (waterIds.length) {
          const waterHits = map.queryRenderedFeatures(waterBox, { layers: waterIds });
          if (waterHits.length) {
            dcReq.current++;
            setSelection(null);
            inspectWater(map, waterHits[0], e.lngLat, setInspected, waterReq);
            return;
          }
        }
        waterReq.current++;
        dcReq.current++;
        setInspected(null);
        setSelection(null);
      });
    });

    mapRef.current = map;
    (window as Window & { __tplMap?: maplibregl.Map }).__tplMap = map;

    return () => {
      map.remove();
      mapRef.current = null;
      delete (window as Window & { __tplMap?: maplibregl.Map }).__tplMap;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded || !mapData || !layersAdded) return;
    
    // 1. Plants Visibility & Filtering
    const activeTechs = Object.keys(techVisibility).filter(k => techVisibility[k]);
    const techFilter: any = activeTechs.length === 0 
      ? ['==', 'false', 'true'] 
      : ['in', ['get', 'plantType'], ['literal', activeTechs]];
    const plantFilter: any = ['all', techFilter, PLANT_CAPACITY_FILTER];
    
    if (map.getLayer('plants-fill')) {
      const plantVis = plantsVisible ? 'visible' : 'none';
      // Flat circles step aside while the columns are up. The hit target stays for taps on the base.
      const columnsOn = mode3d && gridView === 'analysis' && analysisColumns;
      const modelsOn = mode3d && grid3d.detail && plantsVisible;
      const circleVis = plantsVisible && !columnsOn && !modelsOn ? 'visible' : 'none';
      for (const id of ['plants-fill', 'plants-halo', 'plants-icon']) {
        if (!map.getLayer(id)) continue;
        map.setLayoutProperty(id, 'visibility', circleVis);
        map.setFilter(id, plantFilter);
      }
      if (map.getLayer('plants-hit')) {
        map.setLayoutProperty('plants-hit', 'visibility', plantVis);
        map.setFilter('plants-hit', plantFilter);
      }
      if (map.getLayer('plants-labels')) {
        map.setLayoutProperty('plants-labels', 'visibility', plantVis);
        map.setFilter('plants-labels', ['all', techFilter, PLANT_LABEL_FILTER] as any);
      }
    }

    // 2. Transmission Visibility & Filtering
    const txLayers = TX_BAND_DEFS.flatMap(b => [`tx-${b.id}`, `tx-glow-${b.id}`]);
    // A 40 m tower at zoom 13 is a few pixels. The voltage stroke stays until the
    // mesh is close enough to read, so the corridor is not only a row of ticks.
    const linesLive = grid3d.linesLive || placeLines;
    const ribbonsOff = flatLinesHidden(mode3d, linesLive, false, viewZoom);
    const flatStrength = flatLineStrength(mode3d, linesLive, false, viewZoom);

    txLayers.forEach(id => {
      if (map.getLayer(id)) {
        let isBandVisible = false;
        const bandKey = id.replace(/^tx-(glow-)?/, '');
        isBandVisible = !!txBands[bandKey];
        const show = transmissionVisible && isBandVisible && !ribbonsOff;
        map.setLayoutProperty(id, 'visibility', show ? 'visible' : 'none');
        const band = TX_BAND_DEFS.find((item) => item.id === bandKey);
        if (band) {
          const full = id.startsWith('tx-glow-') ? band.glow : 0.9;
          if (show) {
            map.setPaintProperty(id, 'line-opacity', flatStrength < 0.98 ? full * flatStrength : zoomFade(band.minZoom, full) as never);
          }
          try { map.setLayerZoomRange(id, Math.max(0, band.minZoom - 0.5), 24); } catch { /* layer has no zoom range */ }
        }
      }
    });
    if (map.getLayer('tx-voltage-labels')) {
      // Close to a yard the line label sits on the building face. The line color still carries voltage.
      const labelsOn = transmissionVisible && !(mode3d && viewZoom >= 16);
      map.setLayoutProperty('tx-voltage-labels', 'visibility', labelsOn ? 'visible' : 'none');
    }

    // 3. Substations Visibility
    const subVis = substationsVisible ? 'visible' : 'none';
    for (const id of ['substations-fill', 'substations-glow', 'substations-hit']) {
      if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', subVis);
    }

    // 4. Data Centers Visibility
    const dcVis = dcsVisible ? 'visible' : 'none';
    if (map.getLayer('data-centers-fill')) map.setLayoutProperty('data-centers-fill', 'visibility', dcVis);
    if (map.getLayer('data-centers-halo')) map.setLayoutProperty('data-centers-halo', 'visibility', dcVis);

    // 5. Water Visibility
    const waterVis = waterVisible ? 'visible' : 'none';
    [...WATER_LAYER_IDS, 'water-rivers-hit'].forEach(id => {
      if (map.getLayer(id)) {
        map.setLayoutProperty(id, 'visibility', waterVis);
      }
    });
    if (map.getTerrain()) syncDrapedSheets(map, true);

  }, [plantsVisible, transmissionVisible, techVisibility, txBands, dcsVisible, substationsVisible, waterVisible, mapLoaded, mapData, layersAdded, mode3d, gridView, grid3d.detail, grid3d.linesLive, placeLines, analysisColumns, cameraMoving, viewZoom]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !map.isStyleLoaded()) return;
    
    const hasTxHighlight = !!map.getLayer('tx-highlighted');
    const hasSubHighlight = !!map.getLayer('substations-highlighted');
    if (!hasTxHighlight || !hasSubHighlight) return;
    
    const txBaseLayers = TX_BAND_DEFS.flatMap(b => [`tx-${b.id}`, `tx-glow-${b.id}`]);
    const subBaseLayers = ['substations-fill', 'substations-glow'];
    
    // Original opacity values (must match your addLayer definitions)
    const originalOpacity: Record<string, any> = {
      ...Object.fromEntries(TX_BAND_DEFS.map(b => [`tx-${b.id}`, zoomFade(b.minZoom, tierCoreOpacity(b.id))])),
      ...Object.fromEntries(TX_BAND_DEFS.map(b => [`tx-glow-${b.id}`, zoomFade(b.minZoom, b.glow)])),
      'substations-fill': substationFillOpacity,
      'substations-glow': substationGlowOpacity
    };
    
    const applyTxHighlightFilter = (filter: any[] | null) => {
      if (!filter) return;
      const safeFilter = JSON.parse(
        JSON.stringify(filter, (_, v) => v === undefined ? null : v)
      );
      if (map.getLayer('tx-highlighted'))      map.setFilter('tx-highlighted', safeFilter);
      if (map.getLayer('tx-highlighted-glow')) map.setFilter('tx-highlighted-glow', safeFilter);
    };

    if (!selection) {
      // Clear highlights
      applyTxHighlightFilter(['==', ['get', 'OBJECTID'], null]);
      map.setFilter('substations-highlighted', ['==', ['get', 'NAME'], '__never__']);
      // Restore base-layer opacity
      txBaseLayers.forEach(id => {
        if (map.getLayer(id)) {
          map.setPaintProperty(id, 'line-opacity', originalOpacity[id]);
        }
      });
      subBaseLayers.forEach(id => {
        if (map.getLayer(id)) {
          map.setPaintProperty(id, 'circle-opacity', originalOpacity[id]);
        }
      });
      return;
    }
    
    // Something is selected — dim base layers
    txBaseLayers.forEach(id => {
      if (map.getLayer(id)) map.setPaintProperty(id, 'line-opacity', 0.15);
    });
    if (map.getLayer('substations-fill')) {
      map.setPaintProperty('substations-fill', 'circle-opacity', 0.2);
    }
    if (map.getLayer('substations-glow')) {
      map.setPaintProperty('substations-glow', 'circle-opacity', 0.05);
    }
    
    if (selection.type === 'transmission') {
      const { OBJECTID, SUB_1, SUB_2 } = selection.props;
      
      // Highlight the clicked line
      applyTxHighlightFilter(['==', ['get', 'OBJECTID'], OBJECTID]);
      
      // Highlight both endpoints (skip UNKNOWN and NOT AVAILABLE placeholders)
      const sub1 = selection.props?.SUB_1 ?? null;
      const sub2 = selection.props?.SUB_2 ?? null;
      
      const connectedNames = [sub1, sub2].filter(
        (n): n is string =>
          typeof n === 'string' &&
          n.length > 0 &&
          n !== 'null' &&
          n !== 'undefined' &&
          n !== 'NOT AVAILABLE' &&
          !/^UNKNOWN\d*$/i.test(n)
      );
      
      map.setFilter(
        'substations-highlighted',
        connectedNames.length > 0
          ? ['in', ['get', 'NAME'], ['literal', connectedNames]]
          : ['==', ['get', 'NAME'], '__never__']
      );
    } else if (selection.type === 'substation') {
      const rawSubName = selection?.props?.NAME ?? selection?.props?.name ?? null;
      const subName = (rawSubName && 
        rawSubName !== 'null' && 
        rawSubName !== 'undefined' && 
        !/^UNKNOWN\d*$/i.test(rawSubName)
      ) ? rawSubName : null;
      
      if (subName) {
        map.setFilter('substations-highlighted', 
          ['==', ['get', 'NAME'], subName]
        );
      } else {
        map.setFilter('substations-highlighted', 
          ['==', ['get', 'NAME'], '__never__']
        );
        applyTxHighlightFilter(['==', ['get', 'OBJECTID'], null]);
        return;
      }
      
      // Highlight every line touching this substation
      applyTxHighlightFilter([
        'any',
        ['==', ['get', 'SUB_1'], subName],
        ['==', ['get', 'SUB_2'], subName]
      ]);
    } else if (selection.type === 'plant') {
      let cancelled = false;
      const plantId = Number(selection.props?.id);
      const lngLat = selection.lngLat;
      loadGridGraph().then(g => {
        if (cancelled || !map.getLayer('tx-highlighted')) return;
        const tie = tiesForPlant(g, plantId, lngLat);
        applyTxHighlightFilter(tie.lineOids.length
          ? ['in', ['get', 'OBJECTID'], ['literal', tie.lineOids]]
          : ['==', ['get', 'OBJECTID'], null]);
        map.setFilter('substations-highlighted', tie.substationIds.length
          ? ['in', ['to-number', ['get', 'OBJECTID']], ['literal', tie.substationIds]]
          : ['==', ['get', 'NAME'], '__never__']);
      }).catch(() => { /* graph missing: base layers stay dimmed, nothing extra is drawn */ });
      return () => { cancelled = true; };
    }
  }, [selection]);

  useEffect(() => {
    if (!mapLoaded) return;
    let cancelled = false;
    async function init() {
      try {
        const data = await loadMapData();
        if (!cancelled) {
          setMapData(data);
          loadNationalSearchIndex();
        }
      } catch (err) {
        console.error('Failed to load map data', err);
      }
    }
    // Basemap and terrain start first. National plants and lines follow that paint.
    const timer = window.setTimeout(() => { void init(); }, 0);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [mapLoaded]);

  // Enforce visual stacking order: transmission at bottom, then substations, 
  // then plants/data centers on top. Call AFTER all layers are added.
  const enforceLayerOrder = (map: maplibregl.Map) => {
    // Order from BOTTOM to TOP (later entries render on top of earlier ones)
    const orderedLayers = [
      // Transmission lines — drawn first (behind everything)
      ...[...TX_BAND_DEFS].reverse().map(b => `tx-glow-${b.id}`),
      ...[...TX_BAND_DEFS].reverse().map(b => `tx-${b.id}`),
      'tx-voltage-labels',        // Labels above lines
      // Substations — drawn on top of transmission
      'substations-glow',
      'substations-fill',
      'substations-hit',
      // Data centers — drawn on top of substations
      'data-centers-halo',
      'data-centers-fill',
      // Power plants — drawn on top of everything (most important visual)
      'plants-halo',
      'plants-fill',
      'plants-hit',
      'tx-highlighted-glow',       // NEW — glow halo underneath
      'tx-highlighted',             // core line on top of glow
      ...OUTAGE_LINE_LAYER_IDS,   // event lines above the normal transmission paint
      'substations-highlighted',  // NEW — topmost
      'plants-labels'
    ];
    
    orderedLayers.forEach(id => {
      if (map.getLayer(id)) {
        map.moveLayer(id);
      }
    });
    liftRoadNames(map);
  };

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded || !mapData) return;

    // ----- SET / UPDATE SOURCES FROM THE LOADED MAP DATA -----
    const upsertSource = (id: string, data: any) => {
      if (!data || typeof data !== 'object' || data.type !== 'FeatureCollection') return;
      
      const src = map.getSource(id) as any;
      if (src && src.setData) {
        src.setData(data);
      } else if (!src) {
        map.addSource(id, { type: 'geojson', data });
      }
    };

    if (mapData.dataCenters) upsertSource('data-centers', mapData.dataCenters);
    // Transmission lines + substations come from static vector tiles (public/tiles/power,
    // built from HIFLD by scripts/build-power-tiles.mjs): full national network, light on phones.
    if (!map.getSource('tpl-power-tiles')) {
      map.addSource('tpl-power-tiles', {
        type: 'vector',
        tiles: [`${window.location.origin}/tiles/power/{z}/{x}/{y}.pbf`],
        minzoom: 0,
        maxzoom: 9,
        attribution: 'Grid data: HIFLD (U.S. DHS)'
      } as SourceSpecification);
    }

    Object.entries(WATER_SOURCES).forEach(([id, source]) => {
      if (!map.getSource(id)) {
        map.addSource(id, source as SourceSpecification);
      }
    });

    WATER_LAYERS.forEach(layer => {
      if (!map.getLayer(layer.id)) {
        let beforeId = undefined;
        if (map.getLayer('plants-fill')) beforeId = 'plants-fill';
        else if (map.getLayer('data-centers-fill')) beforeId = 'data-centers-fill';
        map.addLayer(layer as LayerSpecification, beforeId);
      }
    });
    if (map.getTerrain()) syncDrapedSheets(map, true);
    // Invisible wide stroke so thin rivers are clickable
    if (map.getSource('water-rivers') && !map.getLayer('water-rivers-hit')) {
      map.addLayer({ id: 'water-rivers-hit', type: 'line', source: 'water-rivers', paint: { 'line-color': '#000', 'line-opacity': 0, 'line-width': 10 } } as any);
    }

    // ----- POWER PLANT LAYERS (vector tiles; halo under core, sized by MW, colored by fuel) -----
    if (map.getSource('tpl-power-tiles')) {
      if (!map.getLayer('plants-halo')) {
        map.addLayer({
          id: 'plants-halo',
          type: 'circle',
          source: 'tpl-power-tiles',
          'source-layer': 'plants',
          minzoom: 2,
          filter: PLANT_CAPACITY_FILTER,
          paint: plantLayerPaint('halo'),
        } as any);
      }
      if (!map.getLayer('plants-fill')) {
        map.addLayer({
          id: 'plants-fill',
          type: 'circle',
          source: 'tpl-power-tiles',
          'source-layer': 'plants',
          minzoom: 2,
          filter: PLANT_CAPACITY_FILTER,
          paint: plantLayerPaint('fill'),
        } as any);
      }
      ensureFuelIcons(map);
      if (!map.getLayer('plants-icon')) {
        map.addLayer({
          id: 'plants-icon',
          type: 'symbol',
          source: 'tpl-power-tiles',
          'source-layer': 'plants',
          minzoom: 6.5,
          filter: PLANT_CAPACITY_FILTER,
          layout: {
            'icon-image': fuelIconExpression() as any,
            'icon-size': ['interpolate', ['linear'], ['zoom'], 6.5, 0.42, 9, 0.58, 12, 0.82],
            'icon-allow-overlap': false,
            'icon-ignore-placement': false,
            'icon-padding': 3,
            'symbol-sort-key': ['*', -1, ['coalesce', ['to-number', ['get', 'capacityMW']], 0]],
          },
        } as any);
      }
      // Invisible, larger than the drawn dot so a phone tap still lands when the circle is 1–3 px.
      if (!map.getLayer('plants-hit')) {
        map.addLayer({
          id: 'plants-hit',
          type: 'circle',
          source: 'tpl-power-tiles',
          'source-layer': 'plants',
          minzoom: 2,
          filter: PLANT_CAPACITY_FILTER,
          paint: plantLayerPaint('hit'),
        } as any);
        setupHandlers(map, 'plants-hit', 'plant');
      }
      // Name + MW at high zoom. Collision keeps the largest plants (lower sort key is placed first).
      if (!map.getLayer('plants-labels')) {
        map.addLayer({
          id: 'plants-labels',
          type: 'symbol',
          source: 'tpl-power-tiles',
          'source-layer': 'plants',
          minzoom: 9,
          layout: {
            'text-field': [
              'case',
              ['>', ['to-number', ['coalesce', ['get', 'capacityMW'], 0]], 0],
              ['concat',
                ['coalesce', ['get', 'name'], ['get', 'Plant_Name'], ''],
                '\n',
                ['to-string', ['round', ['to-number', ['get', 'capacityMW']]]],
                ' MW'
              ],
              ['coalesce', ['get', 'name'], ['get', 'Plant_Name'], '']
            ],
            'text-font': ['Noto Sans Regular'],
            'text-size': ['interpolate', ['linear'], ['zoom'], 9, 11, 12, 12, 16, 12],
            'text-variable-anchor': ['top', 'bottom', 'left', 'right'],
            'text-radial-offset': 0.85,
            'text-justify': 'auto',
            'text-max-width': 10,
            'text-pitch-alignment': 'viewport',
            'text-rotation-alignment': 'viewport',
            'text-allow-overlap': false,
            'text-ignore-placement': false,
            'text-padding': 6,
            'symbol-sort-key': ['*', -1, ['coalesce', ['to-number', ['get', 'capacityMW']], 0]],
          },
          paint: {
            'text-color': '#E8EEF4',
            'text-halo-color': '#05070a',
            'text-halo-width': 1.25,
            'text-halo-blur': 0.4,
            'text-opacity': ['interpolate', ['linear'], ['zoom'], 8, 0, 8.35, 1],
          },
        } as any);
        setupHandlers(map, 'plants-labels', 'plant');
      }
    } else {
      console.warn('Power tiles source missing – skipping plant layers');
    }

    // ----- DATA CENTER LAYERS (diamonds, sized by MW) -----
    if (map.getSource('data-centers')) {
      const diamond = ensureDiamondImage(map);
      const dcColorExpr = [
        'match', ['get', 'type'],
        'Hyperscale', '#c4b49a',
        'Colo', '#9aa3ad',
        'Edge', '#8d8680',
        'IX', '#a39a90',
        '#b7b1a8'
      ];
      const dcLayout = {
        'icon-image': diamond,
        'icon-allow-overlap': true,
        'icon-ignore-placement': true,
      };

      if (!map.getLayer('data-centers-halo')) {
        map.addLayer({
          id: 'data-centers-halo',
          type: 'symbol',
          source: 'data-centers',
          layout: { ...dcLayout, 'icon-size': dcHaloIconSize as any },
          paint: { 'icon-color': dcColorExpr as any, 'icon-opacity': dcHaloOpacity as any }
        });
      }
      if (!map.getLayer('data-centers-fill')) {
        map.addLayer({
          id: 'data-centers-fill',
          type: 'symbol',
          source: 'data-centers',
          layout: { ...dcLayout, 'icon-size': dcFillIconSize as any },
          paint: { 'icon-color': dcColorExpr as any, 'icon-opacity': dcFillOpacity as any }
        });
        setupHandlers(map, 'data-centers-fill', 'dataCenter');
      }
    } else {
      console.warn('Data‑centers source missing – skipping DC layers');
    }


    // ----- SUBSTATION LAYERS (after source is confirmed) -----
    if (map.getSource('tpl-power-tiles')) {
      // Substation nodes: small glowing points sized by max voltage (kV)
      if (!map.getLayer('substations-glow')) {
        map.addLayer({
          id: "substations-glow",
          type: "circle",
          source: "tpl-power-tiles",
          "source-layer": "substations",
          minzoom: 6,
          filter: substationGlowFilter,
          paint: {
            "circle-radius": substationGlowRadius,
            "circle-color": "#8d8680",
            "circle-opacity": substationGlowOpacity,
            "circle-blur": ['interpolate', ['linear'], ['zoom'], 5, 0.35, 8, 0.8, 12, 1]
          }
        } as any);
      }

      if (!map.getLayer('substations-fill')) {
        map.addLayer({
          id: "substations-fill",
          type: "circle",
          source: "tpl-power-tiles",
          "source-layer": "substations",
          minzoom: 6,
          filter: substationFillFilter,
          paint: {
            "circle-radius": substationFillRadius,
            "circle-color": "#c8c2b8",
            "circle-opacity": substationFillOpacity,
          }
        } as any);
      }
      if (!map.getLayer('substations-hit')) {
        map.addLayer({
          id: 'substations-hit',
          type: 'circle',
          source: 'tpl-power-tiles',
          'source-layer': 'substations',
          minzoom: 6,
          filter: substationFillFilter,
          paint: {
            'circle-radius': substationHitRadius(),
            'circle-color': '#000000',
            'circle-opacity': 0,
          }
        } as any);
        setupHandlers(map, 'substations-hit', 'substation');
      }
    } else {
      console.warn('Substations source missing – skipping substation layers');
    }

    // Transmission lines (OpenGridWorks style)
    if (map.getSource('tpl-power-tiles')) {
      // Glowing, voltage-scaled transmission lines (OpenInfraMap / GridStatus look).
      // Each voltage band = a wide blurred low-opacity glow layer under a crisp core line, same hue.
      // Width is data-driven by VOLTAGE (kV) and zoom: thin <115 kV ... thickest at 765 kV.
      const kvNum: any = ['coalesce', ['to-number', ['get', 'VOLTAGE']], 0];
      const widthAt = (k: number[]): any => [
        'interpolate', ['linear'], kvNum,
        69, k[0], 115, k[1], 230, k[2], 345, k[3], 500, k[4], 765, k[5]
      ];
      // Zoom stops cap the pixel width. A pitched view uses the camera zoom for
      // lines at the horizon, so the z12 stop is also the far-line width.
      const txCoreWidth: any = [
        'interpolate', ['linear'], ['zoom'],
        3,  widthAt([0.4, 0.5, 0.65, 0.8, 0.95, 1.1]),
        6,  widthAt([0.5, 0.65, 0.8, 0.95, 1.1, 1.25]),
        9,  widthAt([0.6, 0.75, 0.9, 1.05, 1.2, 1.4]),
        12, widthAt([0.7, 0.9, 1.05, 1.2, 1.4, 1.6])
      ];
      const txGlowWidth: any = [
        'interpolate', ['linear'], ['zoom'],
        3,  widthAt([0.9, 1.1, 1.3, 1.6, 1.9, 2.2]),
        6,  widthAt([1.0, 1.2, 1.5, 1.8, 2.1, 2.5]),
        9,  widthAt([1.1, 1.4, 1.7, 2.0, 2.4, 2.8]),
        12, widthAt([1.3, 1.6, 2.0, 2.3, 2.7, 3.2])
      ];
      const txGlowBlur: any = ['interpolate', ['linear'], ['zoom'], 3, 1.8, 6, 1.35, 9, 0.9, 12, 0.55, 14, 0.35, 16, 0.2];
      const txBandDefs = TX_BAND_DEFS.map(b => ({
        id: b.id,
        color: b.color,
        minZoom: b.minZoom,
        glowOpacity: b.glow,
        coreOpacity: b.id === '69-99' ? 0.7 : (b.id === '100-229' || b.id === '230-344') ? 0.85 : 0.95,
        filter: b.max > 90000 ? ['>=', kvNum, b.min] : ['all', ['>=', kvNum, b.min], ['<', kvNum, b.max]]
      }));
      txBandDefs.forEach(b => {
        const glowId = `tx-glow-${b.id}`;
        const coreId = `tx-${b.id}`;
        if (!map.getLayer(glowId)) {
          map.addLayer({
            id: glowId,
            type: 'line',
            source: 'tpl-power-tiles',
            'source-layer': 'transmission',
            minzoom: Math.max(0, b.minZoom - 0.5),
            filter: b.filter,
            layout: { 'line-cap': 'round', 'line-join': 'round' },
            paint: {
              'line-color': b.color,
              'line-width': txGlowWidth,
              'line-blur': txGlowBlur,
              'line-opacity': zoomFade(b.minZoom, b.glowOpacity),
              'line-opacity-transition': { duration: 450, delay: 0 },
            }
          } as any);
        }
        if (!map.getLayer(coreId)) {
          map.addLayer({
            id: coreId,
            type: 'line',
            source: 'tpl-power-tiles',
            'source-layer': 'transmission',
            minzoom: Math.max(0, b.minZoom - 0.5),
            filter: b.filter,
            layout: { 'line-cap': 'round', 'line-join': 'round' },
            paint: {
              'line-color': b.color,
              'line-width': txCoreWidth,
              'line-opacity': zoomFade(b.minZoom, b.coreOpacity),
              'line-opacity-transition': { duration: 450, delay: 0 },
            }
          } as any);
          setupHandlers(map, coreId, 'transmission');
        }
      });

      // Transmission labels
      if (!map.getLayer('tx-voltage-labels')) {
        map.addLayer({
          id: 'tx-voltage-labels',
          type: 'symbol',
          source: 'tpl-power-tiles',
          'source-layer': 'transmission',
          minzoom: 8,  // Only show when zoomed in enough to read
          // Skip placeholder / missing voltages
          filter: [
            'all',
            ['>', ['coalesce', ['to-number', ['get', 'VOLTAGE']], 0], 0],
            ['>=', ['coalesce', ['to-number', ['get', 'VOLTAGE']], 0], ['step', ['zoom'], 345, 5, 230, 7, 100, 9, 69]],
          ],
          layout: {
            'symbol-placement': 'line',       // Labels follow the line path
            'symbol-spacing': 2400,
            'text-field': [
              'concat',
              // Format as "345 kV" — strip decimals for whole-number voltages
              ['to-string', ['round', ['to-number', ['get', 'VOLTAGE']]]],
              ' kV'
            ],
            'text-font': ['Noto Sans Regular'],  // OpenFreeMap glyphs (Open Sans 404s there)
            'text-size': [
              'interpolate', ['linear'], ['zoom'],
              9, 11,
              12, 12,
              16, 12
            ],
            'text-rotation-alignment': 'map',  // Rotate with line (not screen)
            'text-pitch-alignment': 'viewport',
            'text-keep-upright': true,         // Flip labels so they're never upside-down
            'text-anchor': 'center',
            'text-offset': [0, -0.6],          // Nudge slightly above the line
            'text-allow-overlap': false,
            'text-ignore-placement': false,
            'text-optional': true,
            'text-padding': 14
          },
          paint: {
            // Color matches the voltage tier
            'text-color': VOLTAGE_COLOR_EXPR as any,
            'text-halo-color': '#0B1220',     // dark halo so it reads on dark basemap
            'text-halo-width': 1.5,
            'text-halo-blur': 0.5,
            'text-opacity': [
              'interpolate', ['linear'], ['zoom'],
              8, 0,      // fade in starting at zoom 8
              8.5, 0.8,
              10, 1
            ]
          }
        });
      }

      // --- GLOW halo underneath the core line ---
      if (!map.getLayer('tx-highlighted-glow')) {
        map.addLayer({
          id: 'tx-highlighted-glow',
          type: 'line',
          source: 'tpl-power-tiles',
          'source-layer': 'transmission',
          filter: ['==', ['get', 'OBJECTID'], null],   // matches nothing initially
          layout: {
            'line-cap': 'round',
            'line-join': 'round'
          },
          paint: {
            'line-color': '#00E5FF',        // electric cyan — spills outward as glow
            'line-width': [
              'interpolate', ['linear'], ['zoom'],
              3, 2,
              6, 2.4,
              9, 2.8,
              12, 3.2
            ],
            'line-opacity': 0.45,
            'line-blur': 1.2
          }
        });
      }

      // --- Crisp core line on top of the glow ---
      if (!map.getLayer('tx-highlighted')) {
        map.addLayer({
          id: 'tx-highlighted',
          type: 'line',
          source: 'tpl-power-tiles',
          'source-layer': 'transmission',
          filter: ['==', ['get', 'OBJECTID'], null],
          layout: {
            'line-cap': 'round',
            'line-join': 'round'
          },
          paint: {
            'line-color': '#3B82F6',        // electric blue — same hex as 345 kV+ tier
            'line-width': [
              'interpolate', ['linear'], ['zoom'],
              3, 1.2,
              6, 1.8,
              9, 2.6,
              12, 3.8
            ],
            'line-opacity': 1,
            'line-blur': 0
          }
        });
      }

      if (!map.getLayer('substations-highlighted')) {
        map.addLayer({
          id: 'substations-highlighted',
          type: 'circle',
          source: 'tpl-power-tiles',
          'source-layer': 'substations',
          filter: ['==', ['get', 'NAME'], '__never__'],  // matches nothing initially
          paint: {
            'circle-radius': [
              'interpolate', ['linear'], ['zoom'],
              6, 6,
              12, 18
            ],
            'circle-color': 'transparent',
            'circle-stroke-width': 3,
            'circle-stroke-color': '#FFFFFF',
            'circle-opacity': 1
          }
        });
      }
    }

    if (mapData.plants && mapData.transmission && mapData.substations && mapData.dataCenters) {
      setLayersAdded(true);
    }
    registerOutageLineLayers(map);
    enforceLayerOrder(map);
  }, [mapData, mapLoaded]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !layersAdded) return;
    writeBasemap(basemap);
    syncImagery(map, basemap === 'satellite');
    const paintGround = () => {
      const pose = cameraSun(map).pose;
      const preset = getLighting().preset;
      const night = preset === 'night' ? 1 : preset === 'day' ? 0 : nightFactor(pose.altitudeDeg);
      syncLongmontGround(map, {
        rich: gridView === 'realistic',
        close: viewZoom >= 15,
        satellite: basemap === 'satellite',
        night,
      });
    };
    paintGround();
    return subscribeLighting(paintGround);
  }, [basemap, layersAdded, gridView, viewZoom]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !layersAdded) return;
    writeHillshade(hillshade);
    syncHillshade(map, hillshade || mode3d, mode3d);
  }, [hillshade, basemap, layersAdded, mode3d]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded) return;

    if (map.getLayer('plants-halo')) {
      map.setPaintProperty('plants-halo', 'circle-radius', plantRadius(PLANT_HALO_EXTRA) as any);
    }
    if (map.getLayer('plants-fill')) {
      map.setPaintProperty('plants-fill', 'circle-radius', plantRadius(0) as any);
    }
    if (map.getLayer('plants-hit')) {
      map.setPaintProperty('plants-hit', 'circle-radius', plantLayerPaint('hit')['circle-radius'] as any);
    }
    if (map.getLayer('data-centers-halo')) {
      map.setLayoutProperty('data-centers-halo', 'icon-size', dcHaloIconSize as any);
      map.setPaintProperty('data-centers-halo', 'icon-opacity', dcHaloOpacity as any);
    }
    if (map.getLayer('data-centers-fill')) {
      map.setLayoutProperty('data-centers-fill', 'icon-size', dcFillIconSize as any);
      map.setPaintProperty('data-centers-fill', 'icon-opacity', dcFillOpacity as any);
    }
  }, [mapLoaded]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !inspected) return;

    const updatePosition = () => {
      if (!inspected.lngLat) return;
      const p = map.project(inspected.lngLat);
      setInspected((prev) =>
        prev
          ? {
              ...prev,
              screenPoint: { x: p.x, y: p.y }
            }
          : prev
      );
    };

    map.on('move', updatePosition);
    map.on('zoom', updatePosition);
    map.on('resize', updatePosition);

    return () => {
      map.off('move', updatePosition);
      map.off('zoom', updatePosition);
      map.off('resize', updatePosition);
    };
  }, [inspected]);

  useEffect(() => subscribePlaceLines(() => setPlaceLines(placeLinesLive())), []);
  useTerrainCamera(mapRef, mapLoaded, mode3d);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded) return;
    return bindCameraUrl(map);
  }, [mapLoaded]);
  // Lines drape on the terrain mesh. Voltage stays in the line color; the old screen-space lift stays off.
  useVoltageLift(mapRef, mapLoaded && layersAdded, false, 0);
  useXrayScene(mapRef, mapLoaded && layersAdded);
  usePlantColumns(
    mapRef,
    mapLoaded && layersAdded,
    mode3d,
    mapData?.plants ?? null,
    techVisibility,
    deckRef,
    gridView === 'analysis' && analysisColumns && plantsVisible,
  );
  // DC3D HOOK — landmark markers in 2D; extruded campuses at zoom >= 13 in 3D. Not tier-gated.
  useDc3dCampuses({
    mapRef,
    ready: mapLoaded && layersAdded,
    mode3d,
    visible: dcsVisible,
    onInspect: (card) => {
      setSelection(null);
      setInspected(card);
    },
  });

  const [inViewCounts, setInViewCounts] = useState<{ voltage: Record<string, number>; fuel: Record<string, number> } | null>(null);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !layersAdded) return;
    let timer = 0;
    const run = () => {
      const voltage: Record<string, number> = {};
      for (const band of TX_BAND_DEFS) {
        const id = `tx-${band.id}`;
        voltage[band.id] = 0;
        if (!map.getLayer(id)) continue;
        try {
          const seen = new Set<string>();
          const hidden = map.getLayoutProperty(id, 'visibility') === 'none';
          const features = hidden
            ? map.querySourceFeatures('tpl-power-tiles', { sourceLayer: 'transmission' })
            : map.queryRenderedFeatures({ layers: [id] });
          for (const feature of features) {
            const props = feature.properties || {};
            if (hidden) {
              const kv = Number(props.VOLTAGE);
              if (!Number.isFinite(kv) || kv < band.min || (band.max < 90000 && kv >= band.max)) continue;
            }
            seen.add(String(props.OBJECTID ?? props.id ?? feature.id));
          }
          voltage[band.id] = seen.size;
        } catch { /* layer not ready */ }
      }
      const fuel: Record<string, number> = {};
      const plantLayer = map.getLayer('plants-hit') ? 'plants-hit' : map.getLayer('plants-fill') ? 'plants-fill' : '';
      if (plantLayer && map.getLayoutProperty(plantLayer, 'visibility') !== 'none') {
        try {
          const seen = new Set<string>();
          for (const feature of map.queryRenderedFeatures({ layers: [plantLayer] })) {
            const props = feature.properties || {};
            const key = String(props.OBJECTID ?? props.id ?? props.name ?? feature.id);
            if (seen.has(key)) continue;
            seen.add(key);
            const tech = String(props.plantType || 'Other');
            fuel[tech] = (fuel[tech] || 0) + 1;
          }
        } catch { /* layer not ready */ }
      }
      setInViewCounts({ voltage, fuel });
    };
    const schedule = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(run, 800);
    };
    map.on('moveend', schedule);
    schedule();
    return () => {
      window.clearTimeout(timer);
      map.off('moveend', schedule);
    };
  }, [layersAdded]);

  let routeSelection: { type: 'transmission' | 'substation'; props: any; lngLat?: [number, number] } | null = null;
  if (selection?.type === 'transmission' || selection?.type === 'substation') routeSelection = selection;
  const routing = useGridRouting(mapRef, routeSelection, mapLoaded && layersAdded);
  const livePanel = useLiveMapLayers(mapRef, mapLoaded);

  return (
    <div className="tpl-map-root" style={{ position: 'fixed', inset: 0 }}>
      <div ref={mapContainer} style={{ width: '100%', height: '100%', background: '#07090c' }} />
      {mapError && (
        <div style={{ position: 'absolute', right: 16, bottom: 16, zIndex: 60, maxWidth: 420, padding: '10px 12px', background: '#1a1212', color: '#f3d2d2', border: '1px solid #5c2a2a', borderRadius: 8, fontSize: 13 }}>
          Map unavailable: {mapError}
        </div>
      )}
      <OutageBanner mapRef={mapRef} mapReady={mapLoaded && layersAdded} showWeather={weatherOn} />
      <View3dToggle on={mode3d} onChange={setMode3d} />
      {mode3d && (
        <GridViewToggle
          view={gridView}
          onView={(view) => { setGridView(view); setWeatherOn(view === 'realistic'); }}
          spin={spinBlades}
          onSpin={setSpinBlades}
          note={grid3d.note}
          weather={weatherOn}
          onWeather={setWeatherOn}
        />
      )}
      <NorthReset mapRef={mapRef} active={mode3d} />
      {mode3d && (
        <React.Suspense fallback={<DockSkeleton />}>
          <TerrainStudio
            mapRef={mapRef}
            active={mode3d}
            selectedLngLat={selection?.lngLat ?? null}
            selectedLineId={selection?.type === 'transmission' ? Number(selection.props?.OBJECTID) || null : null}
            analysisColumns={analysisColumns}
            onAnalysisColumns={setAnalysisColumns}
            routePanel={routing.panel}
            basemap={basemap}
            onBasemap={setBasemap}
          />
        </React.Suspense>
      )}
      <BasemapToggle mode={basemap} onChange={setBasemap} />
      <TerrainToggle on={hillshade} onChange={setHillshade} />
      <TerrainReadout mapRef={mapRef} enabled={hillshade && mapLoaded && !mode3d} />
      <MapShortcuts mapRef={mapRef} mode3d={mode3d} setMode3d={setMode3d} />
      <ClashMarkers mapRef={mapRef} ready={mapLoaded} />
      <MapContextMenu mapRef={mapRef} mapReady={mapLoaded} />
      <FilterPanel
        onSearchSelect={(result) => {
          const map = mapRef.current;
          if (!map) return;

          if (isAddressSuggestion(result)) {
            setSelection(null);
            setInspected(null);
            map.flyTo({
              center: result.center,
              zoom: result.zoom,
              pitch: map.getPitch(),
              bearing: map.getBearing(),
              duration: 1100,
              essential: true,
            });
            dropAddressPin(map, result.center);
            return;
          }

          clearAddressPin();
          const zoom = result.type === 'transmission' ? 10 : 11;
          map.flyTo({
            center: result.center,
            zoom,
            pitch: map.getPitch(),
            bearing: map.getBearing(),
            duration: 1200,
            essential: true
          });

          if (result.type === 'plant' || result.type === 'transmission' || result.type === 'substation') {
            setSelection({
              type: result.type,
              props: result.props,
              lngLat: result.center as [number, number]
            });
          } else {
            setSelection(null);
          }

          const mockedFeature = {
            properties: result.props,
            geometry: { type: 'Point', coordinates: result.center },
          } as any as GeoJSONFeature;

          setInspected(buildInspectedFromFeature(result.type as any, mockedFeature, map, true));
        }}
        layerVis={{
          plants: plantsVisible,
          transmission: transmissionVisible,
          substations: substationsVisible,
          dataCenters: dcsVisible,
          water: waterVisible
        }}
        onToggleLayer={(key) => {
          if (key === 'plants') setPlantsVisible(!plantsVisible);
          if (key === 'substations') setSubstationsVisible(!substationsVisible);
          if (key === 'dataCenters') setDcsVisible(!dcsVisible);
          if (key === 'transmission') setTransmissionVisible(!transmissionVisible);
          if (key === 'water') setWaterVisible(!waterVisible);
        }}
        techFilter={techVisibility}
        onToggleTech={(tech) => setTechVisibility(prev => ({ ...prev, [tech]: !prev[tech] }))}
        txBands={txBands}
        onToggleTxBand={(band: string) => setTxBands(prev => ({ ...prev, [band]: !prev[band] }))}
        relief={mode3d}
        counts={inViewCounts}
      />
      {livePanel}
      {routing.backControl}
      {inspected && (
        <InfoCard
          inspected={inspected}
          mapWidth={mode3d ? Math.max(320, mapSize.width - 320) : mapSize.width}
          mapHeight={mapSize.height}
          onClose={() => {
            waterReq.current++;
            setInspected(null);
            setSelection(null);
          }}
        >
          {!mode3d && inspected.pinned && (inspected.kind === 'transmission' || inspected.kind === 'substation') ? routing.panel : null}
        </InfoCard>
      )}
    </div>
  );
};
