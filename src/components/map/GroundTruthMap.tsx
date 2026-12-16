import React, { useState, useEffect, useRef } from 'react';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { LayerSpecification, SourceSpecification } from 'maplibre-gl';
import { BASEMAP_STYLE, DC_DIAMOND_ID, ensureDiamondImage, installMissingStyleImages } from '../../lib/basemap';
import { SearchBar } from './SearchBar';
import { GroundTruthMapPanel, type LayerVisibility, type FilterState } from './GroundTruthMapPanel';
import { GroundTruthInfoPanel } from './GroundTruthInfoPanel';
import { WATER_SOURCES, WATER_LAYERS, WATER_LAYER_IDS } from '../../lib/waterLayerConfig';
import { InfoCard, type InspectedFeature, type InspectedKind } from './InfoCard';
import { buildPlantCard, buildTransmissionCard, buildDataCenterCard, inspectWater } from '../../lib/cardModels';
import { enrichDataCenterCard } from '../../lib/dcProfile';
import { useGridRouting, type RouteSelection } from './useGridRouting';
import { NorthReset, View3dToggle } from './terrain/View3dControl';
import { useContextLineStyle, usePlantColumns, useTerrainCamera } from './terrain/useRelief';
import { useXrayScene } from '../../lib/map/xrayView';
import { columnFeature, pickPlantColumn } from '../../lib/terrain/plantColumns';
import { flyToFeature, isTerrainDrawing } from '../../lib/terrain/navigate';
import { TERRAIN_SOURCE_ID } from '../../lib/terrain/dem';
import { VIEW3D_MAX_PITCH } from '../../lib/terrain/mode3d';
import { bindCameraUrl, launchView } from '../../lib/map/cameraLink';
import { isCameraMoving, subscribeCameraMotion } from '../../lib/map/cameraMotion';
import { flatLinesHidden } from '../../lib/grid3d/lod';
import { ClashMarkers } from './clash/ClashMarkers';

const TerrainStudio = React.lazy(() => import('./terrain/TerrainStudio'));
import { DockSkeleton, MapShortcuts } from './terrain/shortcuts';
import type { MapboxOverlay } from '@deck.gl/mapbox';
import { GridViewToggle, type GridView } from './grid3d/GridViewToggle';
import { useGrid3dAssets } from './grid3d/useGrid3dAssets';
import { gridRecordCard } from '../../lib/grid3d/cards';
import { GRID3D_MAP_LAYER_IDS } from '../../lib/grid3d/ids';
import { pickGrid3dAsset } from '../../lib/grid3d/pick';
import { lookupGridRecord } from '../../lib/grid3d/records';
import type { FeatureCollection, Point } from 'geojson';
// DC3D HOOK — same free-tier campus models as the grid map. Isolated in src/lib/dc3d.
import { useDc3dCampuses } from './dc3d/useDc3dCampuses';

const mapboxgl = maplibregl;

// Colors matching legend
const statusColors: Record<string, string> = {
  OPERATIONAL: '#5C8C6B',
  BUILDING: '#C49A52',
  APPROVED: '#A63A2A',
  UNDER_REVIEW: '#C4823A',
  ANNOUNCED: '#C4A862',
  RUMORED: '#8C7D52',
  EARLY_WARNING: '#6B6B6B'
};

const cbaColors: Record<string, string> = {
  NONE: 'transparent',
  IN_NEGOTIATION: '#C49A52',
  SIGNED: '#5C8C6B',
  COMPLIANCE_DISPUTED: '#C4522A'
};

const impactColors: Record<string, string> = {
  CRITICAL: '#C4522A',
  ELEVATED: '#C49A52',
  MONITORED: '#5C8C6B',
  NONE: 'transparent'
};

export const GroundTruthMap = () => {
  const mapContainer = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const [mapLoaded, setMapLoaded] = useState(false);
  const [mapError, setMapError] = useState<string | null>(null);
  const [launch] = useState(() => launchView(window.location.href, {
    lon: -96.5, lat: 39.8, zoom: 4, pitch: 0, bearing: 0,
  }));
  const [mode3d, setMode3d] = useState(launch.pitched);
  const [analysisColumns, setAnalysisColumns] = useState(false);
  const mode3dRef = useRef(launch.pitched);
  mode3dRef.current = mode3d;
  const [gridView, setGridView] = useState<GridView>(launch.realistic ? 'realistic' : 'analysis');
  const [weatherOn, setWeatherOn] = useState(launch.realistic);
  const gridViewRef = useRef<GridView>(launch.realistic ? 'realistic' : 'analysis');
  gridViewRef.current = gridView;
  const [spinBlades, setSpinBlades] = useState(true);
  const deckRef = useRef<MapboxOverlay | null>(null);
  const [plantColumns, setPlantColumns] = useState<FeatureCollection<Point> | null>(null);
  const [dataLoaded, setDataLoaded] = useState(false);
  const [cameraMoving, setCameraMovingState] = useState(false);
  
  const [layers, setLayers] = useState<LayerVisibility>({
    OPERATIONAL: true,
    BUILDING: true,
    APPROVED: true,
    UNDER_REVIEW: true,
    ANNOUNCED: true,
    RUMORED: true,
    EARLY_WARNING: true,
    IMPACT_CRITICAL: true,
    IMPACT_ELEVATED: true,
    IMPACT_MONITORED: true,
    CBA_NONE: true,
    CBA_IN_NEGOTIATION: true,
    CBA_SIGNED: true,
    CBA_COMPLIANCE_DISPUTED: true,
    TRANSMISSION: false,
    POWER_PLANTS: false,
    RIVERS: true,
    WATERSHED: false,
    PREEMPTION: false
  });

  const [filters, setFilters] = useState<FilterState>({
    operators: [],
    states: [],
    capacity: [],
    aiFocusedToggle: false
  });

  const [selection, setSelection] = useState<any>(null);
  // OGW-style click-to-inspect card + grid routing (transmission / plants / water / facilities)
  const [inspected, setInspected] = useState<InspectedFeature | null>(null);
  const [routeSel, setRouteSel] = useState<RouteSelection>(null);
  const [mapSize, setMapSize] = useState({ width: 0, height: 0 });
  const waterReq = useRef(0);
  const dcReq = useRef(0);
  const routing = useGridRouting(mapRef, routeSel, mapLoaded && dataLoaded);
  // GRID3D HOOK — same realistic towers, wires, and plant models as /map.
  const grid3d = useGrid3dAssets({
    mapRef,
    ready: mapLoaded && dataLoaded,
    enabled: mode3d,
    plants: plantColumns,
    techOn: null,
    bands: null,
    plantsVisible: layers.POWER_PLANTS && gridView === 'realistic',
    transmissionVisible: layers.TRANSMISSION,
    spin: spinBlades,
  });

  useEffect(() => subscribeCameraMotion(() => setCameraMovingState(isCameraMoving())), []);

  useEffect(() => {
    const el = mapContainer.current;
    if (!el) return;
    const upd = () => setMapSize({ width: el.clientWidth, height: el.clientHeight });
    upd();
    const ro = new ResizeObserver(upd); ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !inspected) return;
    const upd = () => setInspected(prev => {
      if (!prev) return prev;
      const p = map.project(prev.lngLat);
      return { ...prev, screenPoint: { x: p.x, y: p.y } };
    });
    map.on('move', upd);
    return () => { map.off('move', upd); };
  }, [inspected?.id, inspected?.kind]);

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
      touchPitch: false,
      canvasContextAttributes: { antialias: true },
      fadeDuration: 0,
      pixelRatio: Math.min(2, window.devicePixelRatio || 1),
      maxTileCacheSize: 480,
    });
    installMissingStyleImages(map);

    map.on('error', (event: any) => {
      // Ocean/empty tiles of the static power tileset don't exist; the dev server answers with HTML. Not fatal.
      if (event?.sourceId === 'tpl-power-tiles' || event?.sourceId === TERRAIN_SOURCE_ID || String(event?.error?.message || '').includes('/tiles/power/')) return;
      setMapError(event.error?.message || 'Basemap failed to load');
    });

    map.on('load', async () => {
      map.resize();
      setMapError(null);
      setMapLoaded(true);
      (window as Window & { __tplMap?: maplibregl.Map }).__tplMap = map;

      // Load GT GeoJSON
      try {
        const response = await fetch('/data/ground-truth-facilities.geojson');
        const gtData = await response.json();
        
        // Critical: The component might have unmounted during the async fetch above.
        // If so, the map style is undefined, and subsequent calls will crash.
        if (!map.getStyle()) return;
        
        gtData.features.forEach((f: any) => {
          if (f.geometry && f.geometry.coordinates) {
            const [lng, lat] = f.geometry.coordinates;
            if (lat < 14 || lat > 83 || lng < -170 || lng > -50) {
              console.warn(`[gt-facilities] Suspicious coordinate for "${f.properties?.name}": [${lng}, ${lat}]`);
            }
          }
        });
        
        Object.entries(WATER_SOURCES).forEach(([id, source]) => {
          if (!map.getSource(id)) {
            map.addSource(id, source as SourceSpecification);
          }
        });

        WATER_LAYERS.forEach(layer => {
          if (!map.getLayer(layer.id)) {
            map.addLayer(layer as LayerSpecification);
          }
        });
        if (!map.getLayer('water-rivers-hit')) {
          map.addLayer({ id: 'water-rivers-hit', type: 'line', source: 'water-rivers', paint: { 'line-color': '#000', 'line-opacity': 0, 'line-width': 10 } } as any);
        }

        // Context transmission + plants: the same national HIFLD / EIA vector tiles as /map (public/tiles/power)
        if (!map.getSource('tpl-power-tiles')) {
          map.addSource('tpl-power-tiles', {
            type: 'vector', tiles: [`${window.location.origin}/tiles/power/{z}/{x}/{y}.pbf`], minzoom: 0, maxzoom: 9,
            attribution: 'Grid data: HIFLD (U.S. DHS) · EIA-860'
          } as SourceSpecification);
        }
        const contextData = { transmission: true, plants: true };
        if (contextData.plants) {
          map.addLayer({
            id: 'context-plants-layer',
            type: 'circle',
            source: 'tpl-power-tiles',
            'source-layer': 'plants',
            paint: {
              'circle-color': '#5C6470',
              'circle-opacity': 0.5,
              'circle-radius': [
                "interpolate", ["linear"], ["zoom"],
                3, 1.5,
                6, 2.5,
                9, 4
              ]
            }
          });
        }

        map.addSource('gt-facilities', {
          type: 'geojson',
          data: gtData
        });

        // Add impact halo (below markers)
        map.addLayer({
          id: 'gt-impact-halo',
          type: 'circle',
          source: 'gt-facilities',
          paint: {
            'circle-radius': 14,
            'circle-color': [
              'match', ['get', 'impact_tier'],
              'critical', impactColors.CRITICAL,
              'elevated', impactColors.ELEVATED,
              'monitored', impactColors.MONITORED,
              'transparent'
            ],
            'circle-opacity': 0.3,
            'circle-blur': 0.5
          }
        });

        // Add CBA border (behind marker, slightly larger than circle radius)
        map.addLayer({
          id: 'gt-cba-border',
          type: 'circle',
          source: 'gt-facilities',
          paint: {
            'circle-radius': 8,
            'circle-color': 'transparent',
            'circle-stroke-width': [
              'match', ['get', 'cba_status'],
              'none', 0,
              1.5
            ],
            'circle-stroke-color': [
              'match', ['get', 'cba_status'],
              'signed', cbaColors.SIGNED,
              'in_negotiation', cbaColors.IN_NEGOTIATION,
              'disputed', cbaColors.COMPLIANCE_DISPUTED,
              cbaColors.NONE
            ]
          }
        });

        // Data centers are diamonds. The impact halo and CBA ring stay circles behind them.
        ensureDiamondImage(map);
        map.addLayer({
          id: 'gt-markers',
          type: 'symbol',
          source: 'gt-facilities',
          layout: {
            'icon-image': DC_DIAMOND_ID,
            'icon-size': 0.34,
            'icon-allow-overlap': true,
            'icon-ignore-placement': true,
          },
          paint: {
            'icon-color': [
              'match', ['get', 'status'],
              'operational', statusColors.OPERATIONAL,
              'building', statusColors.BUILDING,
              'approved', statusColors.APPROVED,
              'under_review', statusColors.UNDER_REVIEW,
              'announced', statusColors.ANNOUNCED,
              'rumored', statusColors.RUMORED,
              'early_warning', statusColors.EARLY_WARNING,
              '#FFFFFF'
            ],
            'icon-opacity': 0.95,
            'icon-halo-color': '#111111',
            'icon-halo-width': 0.6,
          }
        });

        if (contextData.transmission && map.getLayer('gt-impact-halo')) {
          map.addLayer({
            id: 'context-transmission-glow',
            type: 'line',
            source: 'tpl-power-tiles',
            'source-layer': 'transmission',
            filter: [">=", ["to-number", ["get", "VOLTAGE"]], 60],
            paint: {
              'line-color': '#6B7480',
              'line-opacity': 0.35,
              'line-blur': 4,
              'line-width': [
                "interpolate", ["linear"], ["zoom"],
                3, 2.5,
                6, 4,
                9, 6
              ]
            },
            layout: {
              'line-cap': 'round',
              'line-join': 'round',
              'visibility': 'none'
            }
          }, 'gt-impact-halo');
          
          map.addLayer({
            id: 'context-transmission-layer',
            type: 'line',
            source: 'tpl-power-tiles',
            'source-layer': 'transmission',
            filter: [">=", ["to-number", ["get", "VOLTAGE"]], 60],
            paint: {
              'line-color': '#C4CBD3',
              'line-opacity': 0.75,
              'line-blur': 0,
              'line-width': [
                "interpolate", ["linear"], ["zoom"],
                3, 0.6,
                6, 1.0,
                9, 1.6
              ]
            },
            layout: {
              'line-cap': 'round',
              'line-join': 'round',
              'visibility': 'none'
            }
          }, 'gt-impact-halo');
        }

        setDataLoaded(true);

        map.on('mousemove', 'gt-markers', (e) => {
          map.getCanvas().style.cursor = 'pointer';
          const f = e.features?.[0];
          if (!f) return;
          const ll = (f.geometry as any).coordinates as [number, number];
          const pt = map.project(ll);
          setInspected(prev => (prev?.pinned ? prev : buildDataCenterCard(f.properties, { lngLat: ll, screenPoint: { x: pt.x, y: pt.y }, pinned: false })));
        });
        map.on('mouseleave', 'gt-markers', () => {
          map.getCanvas().style.cursor = '';
          setInspected(prev => (prev?.pinned ? prev : null));
        });
        // Unified click: facilities > plants > transmission > water (4 px tolerance)
        map.on('click', (e) => {
          if (isTerrainDrawing(map)) return;
          const order: [string[], InspectedKind][] = [
            [['gt-markers'], 'dataCenter'], [['context-plants-layer'], 'plant'],
            [['context-transmission-layer'], 'transmission'], [['water-lakes-fill', 'water-rivers-hit'], 'water'],
          ];
          const box: [[number, number], [number, number]] = [[e.point.x - 4, e.point.y - 4], [e.point.x + 4, e.point.y + 4]];
          for (const [ids, kind] of order) {
            if (kind === 'plant' && mode3dRef.current && gridViewRef.current === 'realistic') {
              // GRID3D HOOK — tower, wire, turbine, and plant-model clicks.
              const asset = pickGrid3dAsset(deckRef.current, e.point.x, e.point.y);
              const drapedIds = GRID3D_MAP_LAYER_IDS.filter((id) => map.getLayer(id));
              const draped = !asset && drapedIds.length ? map.queryRenderedFeatures(box, { layers: drapedIds }) : [];
              const record = asset || lookupGridRecord(String(draped[0]?.properties?.gid || ''));
              if (record) {
                waterReq.current++;
                setRouteSel(null);
                setInspected(gridRecordCard(record, { x: e.point.x, y: e.point.y }));
                flyToFeature(map, record.lngLat, 14);
                return;
              }
            }
            if (kind === 'plant' && mode3dRef.current && gridViewRef.current === 'analysis') {
              const picked = pickPlantColumn(deckRef.current, e.point.x, e.point.y);
              if (picked) {
                const feature = columnFeature(picked);
                waterReq.current++;
                const ll = feature.geometry.coordinates as [number, number];
                const pt = map.project(ll);
                setRouteSel(null);
                setInspected(buildPlantCard(feature.properties, { lngLat: ll, screenPoint: { x: pt.x, y: pt.y }, pinned: true }));
                flyToFeature(map, ll, 12);
                return;
              }
            }
            const layers = ids.filter(id => map.getLayer(id) && map.getLayoutProperty(id, 'visibility') !== 'none');
            if (!layers.length) continue;
            const fs = map.queryRenderedFeatures(box, { layers });
            if (!fs.length) continue;
            const f = fs[0];
            if (kind === 'water') { setRouteSel(null); inspectWater(map, f, e.lngLat, setInspected, waterReq); return; }
            waterReq.current++;
            const ll: [number, number] = f.geometry.type === 'Point' ? (f.geometry as any).coordinates : [e.lngLat.lng, e.lngLat.lat];
            const pt = map.project(ll);
            const base = { lngLat: ll, screenPoint: { x: pt.x, y: pt.y }, pinned: true };
            flyToFeature(map, ll, kind === 'transmission' ? 10 : 12);
            if (kind === 'dataCenter') {
              setSelection(f.properties); setRouteSel(null);
              const card = buildDataCenterCard(f.properties, base);
              setInspected(card);
              const token = ++dcReq.current;
              enrichDataCenterCard(f.properties || {}, base).then(next => {
                if (token !== dcReq.current) return;
                setInspected(prev => prev && prev.pinned && prev.kind === 'dataCenter' && prev.id === next.id
                  ? { ...next, screenPoint: prev.screenPoint }
                  : prev);
              });
            }
            else if (kind === 'plant') { setRouteSel(null); setInspected(buildPlantCard(f.properties, base)); }
            else { setRouteSel({ type: 'transmission', props: f.properties, lngLat: ll }); setInspected(buildTransmissionCard(f.properties, base)); }
            return;
          }
          waterReq.current++;
          dcReq.current++;
          setInspected(null); setRouteSel(null);
        });

      } catch(e) {
        console.error("Failed to load GT data", e);
      }
    });

    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded || !dataLoaded) return;

    // Apply filters based on the LayerVisibility and FilterState
    const activeStatuses = (['OPERATIONAL', 'BUILDING', 'APPROVED', 'UNDER_REVIEW', 'ANNOUNCED', 'RUMORED', 'EARLY_WARNING'] as any[])
      .filter(k => layers[k as keyof LayerVisibility])
      .map(s => s.toLowerCase());
      
    // Default filter allows none.
    let filterArr: any[] = ['all', ['in', ['get', 'status'], ['literal', activeStatuses]]];

    if (filters.aiFocusedToggle) {
      filterArr.push(['==', ['get', 'ai_focused'], true]);
    }
    
    if (filters.operators.length > 0) {
      filterArr.push(['in', ['get', 'operator'], ['literal', filters.operators]]);
    }
    
    if (filters.states.length > 0) {
      filterArr.push(['in', ['get', 'state'], ['literal', filters.states]]);
    }
    
    if (filters.capacity.length > 0) {
      const cap = filters.capacity[0];
      if (cap === '1000+') {
        filterArr.push(['>=', ['coalesce', ['get', 'capacity_mw'], 0], 1000]);
      } else if (cap === '500-1000') {
        filterArr.push(['all', ['>=', ['coalesce', ['get', 'capacity_mw'], 0], 500], ['<', ['coalesce', ['get', 'capacity_mw'], 0], 1000]]);
      } else if (cap === '100-500') {
        filterArr.push(['all', ['>=', ['coalesce', ['get', 'capacity_mw'], 0], 100], ['<', ['coalesce', ['get', 'capacity_mw'], 0], 500]]);
      } else if (cap === '0-100') {
        filterArr.push(['all', ['>', ['coalesce', ['get', 'capacity_mw'], 0], 0], ['<', ['coalesce', ['get', 'capacity_mw'], 0], 100]]);
      } else if (cap === 'unknown') {
        filterArr.push(['==', ['typeof', ['get', 'capacity_mw']], 'null']);
      }
    }
    
    // Impact visibility (just toggling impact layers isn't a direct filter on the markers unless they want it to be. 
    // Wait, the spec says "overlay — applies a ring/halo to markers". So if unchecked, halo disappears. 
    // Let's filter the halo layer.
    const activeImpacts = ['CRITICAL', 'ELEVATED', 'MONITORED'].filter(k => layers[('IMPACT_' + k) as keyof LayerVisibility]).map(s => s.toLowerCase());
    map.setFilter('gt-impact-halo', [...filterArr, ['in', ['get', 'impact_tier'], ['literal', activeImpacts]]] as any);

    const activeCbas = ['NONE', 'IN_NEGOTIATION', 'SIGNED', 'COMPLIANCE_DISPUTED'].filter((k: string) => layers[('CBA_' + k) as keyof LayerVisibility]).map(s => s.toLowerCase().replace('compliance_disputed', 'disputed'));
    map.setFilter('gt-cba-border', [...filterArr, ['in', ['get', 'cba_status'], ['literal', activeCbas]]] as any);

    map.setFilter('gt-markers', filterArr as any);
    
    const txVis = layers.TRANSMISSION && !flatLinesHidden(mode3d, grid3d.linesLive, cameraMoving) ? 'visible' : 'none';
    ['context-transmission-glow', 'context-transmission-layer'].forEach(id => {
      if (map.getLayer(id)) {
        map.setLayoutProperty(id, 'visibility', txVis);
      }
    });
    if (map.getLayer('context-plants-layer')) {
      const columnsOn = mode3d && gridView === 'analysis' && analysisColumns;
      const modelsOn = mode3d && gridView === 'realistic' && grid3d.detail;
      const plantCircles = layers.POWER_PLANTS && !columnsOn && !modelsOn;
      map.setLayoutProperty('context-plants-layer', 'visibility', plantCircles ? 'visible' : 'none');
    }

    const waterVis = layers.RIVERS ? 'visible' : 'none';
    [...WATER_LAYER_IDS, 'water-rivers-hit'].forEach(id => {
      if (map.getLayer(id)) {
        map.setLayoutProperty(id, 'visibility', waterVis);
      }
    });
    
  }, [layers, filters, mapLoaded, dataLoaded, mode3d, gridView, grid3d.detail, grid3d.linesLive, analysisColumns, cameraMoving]);

  useEffect(() => {
    if (!mode3d || !analysisColumns || !layers.POWER_PLANTS || plantColumns) return;
    let cancel = false;
    fetch('/data/plants.geojson')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((data) => { if (!cancel) setPlantColumns(data); })
      .catch(() => { /* columns stay off; the flat layer returns when 3D is off */ });
    return () => { cancel = true; };
  }, [mode3d, analysisColumns, layers.POWER_PLANTS, plantColumns]);

  useTerrainCamera(mapRef, mapLoaded, mode3d);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded) return;
    return bindCameraUrl(map);
  }, [mapLoaded]);
  useContextLineStyle(mapRef, mapLoaded && dataLoaded, mode3d && layers.TRANSMISSION);
  useXrayScene(mapRef, mapLoaded && dataLoaded);
  usePlantColumns(
    mapRef,
    mapLoaded && dataLoaded,
    mode3d,
    plantColumns,
    null,
    deckRef,
    gridView === 'analysis' && analysisColumns && layers.POWER_PLANTS,
  );
  // DC3D HOOK — landmark markers in 2D; halls at zoom >= 13 in 3D. Not tier-gated.
  useDc3dCampuses({
    mapRef,
    ready: mapLoaded && dataLoaded,
    mode3d,
    visible: true,
    onInspect: (card) => {
      setRouteSel(null);
      setInspected(card);
    },
  });

  return (
    <>
      <div ref={mapContainer} style={{ width: '100%', height: '100%' }} />
      {mapError && (
        <div style={{ position: 'absolute', left: 72, bottom: 24, zIndex: 60, maxWidth: 420, padding: '10px 12px', background: '#1a1212', color: '#f3d2d2', border: '1px solid #5c2a2a', borderRadius: 8, fontSize: 13 }}>
          Map unavailable: {mapError}
        </div>
      )}
      <View3dToggle on={mode3d} onChange={setMode3d} besidePanel />
      {mode3d && (
        <GridViewToggle
          view={gridView}
          onView={(view) => { setGridView(view); setWeatherOn(view === 'realistic'); }}
          spin={spinBlades}
          onSpin={setSpinBlades}
          note={grid3d.note}
          weather={weatherOn}
          onWeather={setWeatherOn}
          besidePanel
        />
      )}
      <NorthReset mapRef={mapRef} active={mode3d} besidePanel />
      {mode3d && (
        <React.Suspense fallback={<DockSkeleton />}>
          <TerrainStudio
            mapRef={mapRef}
            active={mode3d}
            besidePanel
            selectedLngLat={routeSel?.lngLat ?? null}
            selectedLineId={routeSel?.type === 'transmission' ? Number(routeSel.props?.OBJECTID) || null : null}
            analysisColumns={analysisColumns}
            onAnalysisColumns={setAnalysisColumns}
            routePanel={routing.panel}
          />
        </React.Suspense>
      )}
      <MapShortcuts mapRef={mapRef} mode3d={mode3d} setMode3d={setMode3d} />
      <ClashMarkers mapRef={mapRef} ready={mapLoaded} />
      <SearchBar onSelect={() => {}} />
      {routing.backControl}
      <GroundTruthMapPanel layers={layers} setLayers={setLayers} filters={filters} setFilters={setFilters} />
      {selection && (
        <GroundTruthInfoPanel selection={selection} onClose={() => setSelection(null)} />
      )}
      {inspected && (
        <InfoCard inspected={inspected} mapWidth={mode3d ? Math.max(320, mapSize.width - 320) : mapSize.width} mapHeight={mapSize.height}
          onClose={() => { waterReq.current++; setInspected(null); setRouteSel(null); }}>
          {!mode3d && inspected.pinned && inspected.kind === 'transmission' ? routing.panel : null}
        </InfoCard>
      )}
    </>
  );
};
