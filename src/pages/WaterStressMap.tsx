import React, { useState, useEffect, useRef, useMemo } from 'react';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { LayerSpecification, SourceSpecification } from 'maplibre-gl';
import { BASEMAP_STYLE, DC_DIAMOND_ID, ensureDiamondImage, installMissingStyleImages } from '../lib/basemap';
import { Layers, Droplets, Droplet, Globe, ArrowLeft, X } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { MapLayoutShell } from '../components/map/MapLayoutShell';
import { WATER_SOURCES, WATER_LAYERS, WATER_LAYER_IDS } from '../lib/waterLayerConfig';
import { InfoCard, type InspectedFeature } from '../components/map/InfoCard';
import { PollutionPanel } from '../components/map/water/PollutionPanel';
import { mountWatershedPollution, type PollutionLoadStatus, type WatershedPollutionHandle } from '../components/map/water/mountPollution';
import { ECHO_LAYER_ID, HUC_FILL_ID } from '../components/map/water/pollutionStyle';
import { announceLegendSheet, isPhonePanel, PhoneLauncher, PhoneSheetBackdrop, PhoneSheetBar, useCloseForCardSheet, useCloseForOtherSheet, usePhonePanel } from '../components/map/phonePanel';
import { inspectWater, loadWaterEnrich, hydroInBasin, buildPlantCard, buildDataCenterCard, type WaterEnrich } from '../lib/cardModels';
import { fmtMW } from '../lib/gridGraph';
import { NorthReset, View3dToggle } from '../components/map/terrain/View3dControl';
import { useTerrainCamera } from '../components/map/terrain/useRelief';
import { isTerrainDrawing } from '../lib/terrain/navigate';
import { TERRAIN_SOURCE_ID } from '../lib/terrain/dem';

const TerrainStudio = React.lazy(() => import('../components/map/terrain/TerrainStudio'));
import { DockSkeleton, MapShortcuts } from '../components/map/terrain/shortcuts';

const mapboxgl = maplibregl;

function HeaderStats({ basins, highStress, facilities }: { basins: number, highStress: number, facilities: number }) {
  return (
    <div className="bg-[var(--gt-bg)] border border-[var(--gt-border)] p-4 flex flex-col gap-3">
      <div>
        <h2 className="text-xl font-bold uppercase tracking-tight text-[var(--gt-text)]">Water Stress</h2>
        <p className="text-[10px] uppercase font-bold text-[var(--gt-text-muted)] tracking-widest">Baseline · HUC6 · North America</p>
      </div>
      <div className="grid grid-cols-3 gap-2 pt-2 border-t border-[var(--gt-border)]">
        <div>
          <div className="text-[10px] font-bold text-[var(--gt-text-muted)] uppercase">Basins</div>
          <div className="text-lg font-bold text-[var(--gt-text)]">{basins}</div>
        </div>
        <div>
          <div className="text-[10px] font-bold text-[#C4522A] uppercase">High-Stress</div>
          <div className="text-lg font-bold text-[#C4522A]">{highStress}</div>
        </div>
        <div>
          <div className="text-[10px] font-bold text-[var(--gt-text-muted)] uppercase">Facilities</div>
          <div className="text-lg font-bold text-[var(--gt-text)]">{facilities}</div>
        </div>
      </div>
      <div className="text-[8px] text-[var(--gt-text-faint)] uppercase tracking-wider text-right pt-2 border-t border-[var(--gt-border)]">
        Data: WRI Aqueduct 4.0 · USGS HUC6 · Natural Earth · TPL Research
      </div>
    </div>
  );
}

export function WaterStressMap() {
  const navigate = useNavigate();
  const [hoverInfo, setHoverInfo] = useState<any>(null);
  const [selectedBasin, setSelectedBasin] = useState<any>(null);

  const [basinsData, setBasinsData] = useState<any>(null);
  const [facilitiesData, setFacilitiesData] = useState<any>(null);

  // Stats
  const [stats, setStats] = useState({ basins: 0, highStress: 0, facilities: 0 });

  // Filters
  const [filters, setFilters] = useState({
    countries: [] as string[],
    states: [] as string[],
    bands: ['Low', 'Low-Medium', 'Medium', 'High', 'Extremely High', 'Unknown'] as string[],
    showBws: true,
    showDataCenters: true,
    showWaterBodies: true,
    showHydro: true,
    showImpaired: false,
    showViolations: false,
    shadeDraftIndex: false,
  });

  const mapContainer = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const [mapError, setMapError] = useState<string | null>(null);
  const [mapReady, setMapReady] = useState(false);
  const [mode3d, setMode3d] = useState(false);
  // OGW-style cards for water bodies + EIA-860 hydro plants; hydro totals per Aqueduct basin
  const [inspected, setInspected] = useState<InspectedFeature | null>(null);
  const phone = usePhonePanel();
  const [panelOpen, setPanelOpen] = useState(() => !isPhonePanel());
  const closePanel = () => setPanelOpen(false);
  useEffect(() => { if (phone) setPanelOpen(false); }, [phone]);
  useCloseForCardSheet(phone && panelOpen, closePanel);
  useCloseForOtherSheet(phone && panelOpen, closePanel, 'water');
  const [enrich, setEnrich] = useState<WaterEnrich | null>(null);
  const [mapSize, setMapSize] = useState({ width: 0, height: 0 });
  const waterReq = useRef(0);
  const pollutionRef = useRef<WatershedPollutionHandle | null>(null);
  const [pollutionStatus, setPollutionStatus] = useState<PollutionLoadStatus>({ watersheds: 'idle', violations: 'idle' });
  const pollutionStatusRef = useRef(setPollutionStatus);
  pollutionStatusRef.current = setPollutionStatus;
  const filtersRef = useRef(filters);
  filtersRef.current = filters;
  const skipBasin = useRef(false);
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
  const basinHydro = useMemo(() => {
    if (!selectedBasin || !enrich || !basinsData) return null;
    const full = basinsData.features.find((f: any) => f.properties.huc6_code === selectedBasin.huc6_code);
    if (!full) return null;
    const list = hydroInBasin(enrich, full.geometry);
    return { list, mw: list.reduce((a: number, h: any) => a + (h[2] || 0), 0), ps: list.reduce((a: number, h: any) => a + (h[3] || 0), 0) };
  }, [selectedBasin, enrich, basinsData]);

  useEffect(() => {
    if (!mapContainer.current || mapRef.current) return;

    const map = new mapboxgl.Map({
      container: mapContainer.current,
      style: BASEMAP_STYLE,
      center: [-95, 38],
      zoom: 3.5,
      pitch: 0,
      bearing: 0,
      maxPitch: 0,
      dragRotate: false,
      touchPitch: false,
      canvasContextAttributes: { antialias: true },
      fadeDuration: 300,
      pixelRatio: Math.min(2, window.devicePixelRatio || 1),
    });
    installMissingStyleImages(map);

    map.on('error', (event: any) => {
      if (event?.sourceId === TERRAIN_SOURCE_ID) return;
      setMapError(event.error?.message || 'Basemap failed to load');
    });

    map.on('load', () => {
      map.resize();
      setMapError(null);
      setMapReady(true);
      map.addControl(new mapboxgl.NavigationControl({ showCompass: false }), 'bottom-left');
      
      const loadData = async () => {
        try {
          const [bResponse, fResponse] = await Promise.all([
            fetch('/data/water/aqueduct_huc6_na.geojson'),
            fetch('/data/ground-truth-facilities.geojson')
          ]);
          
          const bData = await bResponse.json();
          const fData = await fResponse.json();

          if (!map.getStyle()) return;

          // Runtime boundary check for North America roughly
          fData.features.forEach((f: any) => {
            if (f.geometry && f.geometry.coordinates) {
              const [lng, lat] = f.geometry.coordinates;
              // Very rough NA bounding box
              if (lat < 14 || lat > 83 || lng < -170 || lng > -50) {
                console.warn(`[gt-facilities] Suspicious coordinate for "${f.properties?.name}": [${lng}, ${lat}]`);
              }
            }
          });

          setBasinsData(bData);
          setFacilitiesData(fData);

          Object.entries(WATER_SOURCES).forEach(([id, source]) => {
            if (!map.getSource(id)) {
              map.addSource(id, source as SourceSpecification);
            }
          });

          map.addSource('basins', { type: 'geojson', data: bData });
          
          map.addLayer({
            id: 'water-stress-fill',
            type: 'fill',
            source: 'basins',
            layout: { visibility: filters.showBws ? 'visible' : 'none' },
            paint: {
              'fill-color': [
                'match',
                ['get', 'bws_label'],
                'Low', '#2C4A5E',
                'Low-Medium', '#4A6178',
                'Medium', '#8C7D52',
                'High', '#C4823A',
                'Extremely High', '#C4522A',
                'Unknown', '#444444',
                '#1A2A35'
              ],
              'fill-opacity': [
                'match',
                ['get', 'bws_label'],
                filters.bands, 0.65,
                0.1
              ] as any
            }
          });
          
          map.addLayer({
            id: 'water-stress-outline',
            type: 'line',
            source: 'basins',
            paint: {
              'line-color': '#1A2A35',
              'line-width': 0.5,
              'line-opacity': 0.4
            }
          });

          WATER_LAYERS.forEach(layer => {
            if (!map.getLayer(layer.id)) {
              map.addLayer(layer as LayerSpecification);
            }
          });

          map.addSource('facilities', { type: 'geojson', data: fData });
          
          ensureDiamondImage(map);
          map.addLayer({
            id: 'data-centers-context',
            type: 'symbol',
            source: 'facilities',
            layout: {
              visibility: filters.showDataCenters ? 'visible' : 'none',
              'icon-image': DC_DIAMOND_ID,
              'icon-size': 0.28,
              'icon-allow-overlap': true,
              'icon-ignore-placement': true,
            },
            paint: {
              'icon-color': '#FFFFFF',
              'icon-opacity': 0.9,
              'icon-halo-color': '#1A2A35',
              'icon-halo-width': 1,
            }
          });

          // EIA-860 hydro plants (Hydro_MW / pumped storage), sized by MW
          try {
            const we = await loadWaterEnrich();
            setEnrich(we);
            if (map.getStyle() && !map.getSource('hydro-plants')) {
              map.addSource('hydro-plants', { type: 'geojson', data: { type: 'FeatureCollection', features: we.hydroPlants.map((h: any) => ({
                type: 'Feature', geometry: { type: 'Point', coordinates: [h[4], h[5]] },
                properties: { id: h[0], name: h[1], Plant_Name: h[1], Hydro_MW: h[2], Ps_MW: h[3], capacityMW: (h[2] || 0) + (h[3] || 0), plantType: 'Hydro', Utility: h[6], state: h[7], status: 'operating' } })) } as any });
              map.addLayer({ id: 'hydro-plants-layer', type: 'circle', source: 'hydro-plants',
                layout: { visibility: 'visible' },
                paint: { 'circle-color': '#1BBCA9', 'circle-opacity': 0.85, 'circle-stroke-color': 'rgba(255,255,255,0.4)', 'circle-stroke-width': 0.5,
                  'circle-radius': ['interpolate', ['linear'], ['sqrt', ['get', 'capacityMW']], 0, 1.5, 10, 4, 30, 8, 60, 13] } } as any);
            }
          } catch (err) { console.warn('water-enrich.json not loaded', err); }
          try {
            if (map.getStyle()) {
              const api = mountWatershedPollution(map, (s) => pollutionStatusRef.current(s));
              pollutionRef.current = api;
              const f = filtersRef.current;
              api.setVisibility({ watersheds: f.showImpaired, violations: f.showViolations, draftIndex: f.shadeDraftIndex });
            }
          } catch (err) { console.warn('watershed pollution layer failed', err); }
          if (map.getSource('water-rivers') && !map.getLayer('water-rivers-hit')) {
            map.addLayer({ id: 'water-rivers-hit', type: 'line', source: 'water-rivers', paint: { 'line-color': '#000', 'line-opacity': 0, 'line-width': 10 } } as any);
          }

          const highStressBasins = bData.features.filter((f: any) => f.properties.bws_label === 'High' || f.properties.bws_label === 'Extremely High');
          
          // Point in polygon helper
          const pointInPoly = (pt: number[], poly: number[][]) => {
            let x = pt[0], y = pt[1];
            let inside = false;
            for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
              let xi = poly[i][0], yi = poly[i][1];
              let xj = poly[j][0], yj = poly[j][1];
              let intersect = ((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi);
              if (intersect) inside = !inside;
            }
            return inside;
          };

          let highStressFacilities = 0;
          for (const fac of fData.features) {
            if (!fac.geometry || !fac.geometry.coordinates) continue;
            const pt = fac.geometry.coordinates;
            let inHighStress = false;
            for (const b of highStressBasins) {
              if (b.geometry?.type === 'Polygon' && b.geometry.coordinates?.[0]) {
                if (pointInPoly(pt, b.geometry.coordinates[0])) {
                  inHighStress = true;
                  break;
                }
              } else if (b.geometry?.type === 'MultiPolygon') {
                for (const poly of b.geometry.coordinates) {
                  if (pointInPoly(pt, poly[0])) {
                    inHighStress = true;
                    break;
                  }
                }
                if (inHighStress) break;
              }
            }
            if (inHighStress) highStressFacilities++;
          }

          setStats({ basins: bData.features.length, highStress: highStressBasins.length, facilities: highStressFacilities });
          setBasinsData(bData);
          setFacilitiesData(fData);
        } catch (e) {
          console.error("Could not load map data", e);
        }
      };

      loadData();
      
      map.on('click', (e) => {
        if (isTerrainDrawing(map)) return;
        skipBasin.current = false;
        const box: [[number, number], [number, number]] = [[e.point.x - 4, e.point.y - 4], [e.point.x + 4, e.point.y + 4]];
        const vis = (ids: string[]) => ids.filter(id => map.getLayer(id) && map.getLayoutProperty(id, 'visibility') !== 'none');
        const hy = vis(['hydro-plants-layer']).length ? map.queryRenderedFeatures(box, { layers: vis(['hydro-plants-layer']) }) : [];
        if (hy.length) {
          waterReq.current++;
          const f = hy[0]; const ll = (f.geometry as any).coordinates as [number, number]; const pt = map.project(ll);
          const card = buildPlantCard(f.properties, { lngLat: ll, screenPoint: { x: pt.x, y: pt.y }, pinned: true });
          card.badges = [{ label: 'EIA-860', href: 'https://www.eia.gov/electricity/data/eia860/' }];
          setInspected(card);
          return;
        }
        const dc = vis(['data-centers-context']).length ? map.queryRenderedFeatures(box, { layers: vis(['data-centers-context']) }) : [];
        if (dc.length) {
          waterReq.current++;
          const f = dc[0]; const ll = (f.geometry as any).coordinates as [number, number]; const pt = map.project(ll);
          const card = buildDataCenterCard(f.properties, { lngLat: ll, screenPoint: { x: pt.x, y: pt.y }, pinned: true });
          card.badges = [...(card.badges || []), { label: 'View on map', href: `/ground-truth/map?facility=${f.properties.slug}` }];
          setHoverInfo(null); setInspected(card);
          return;
        }
        const echoL = vis([ECHO_LAYER_ID]);
        const echoHits = echoL.length ? map.queryRenderedFeatures(box, { layers: echoL }) : [];
        if (echoHits.length && pollutionRef.current) {
          waterReq.current++;
          skipBasin.current = true;
          const f = echoHits[0];
          const ll = (f.geometry as any).coordinates as [number, number];
          const pt = map.project(ll);
          setHoverInfo(null);
          setInspected(pollutionRef.current.cardFor(f, ll, { x: pt.x, y: pt.y }));
          return;
        }
        const wl = vis(['water-lakes-fill', 'water-rivers-hit']);
        const wf = wl.length ? map.queryRenderedFeatures(box, { layers: wl }) : [];
        if (wf.length) { inspectWater(map, wf[0], e.lngLat, setInspected, waterReq); return; }
        const hucL = vis([HUC_FILL_ID]);
        const hucHits = hucL.length ? map.queryRenderedFeatures(box, { layers: hucL }) : [];
        if (hucHits.length && pollutionRef.current) {
          waterReq.current++;
          skipBasin.current = true;
          const ll: [number, number] = [e.lngLat.lng, e.lngLat.lat];
          setHoverInfo(null);
          setInspected(pollutionRef.current.cardFor(hucHits[0], ll, { x: e.point.x, y: e.point.y }));
          return;
        }
        waterReq.current++;
        setInspected(null);
      });
      map.on('mousemove', 'hydro-plants-layer', () => { map.getCanvas().style.cursor = 'pointer'; });
      map.on('mouseleave', 'hydro-plants-layer', () => { map.getCanvas().style.cursor = ''; });

      map.on('click', 'water-stress-fill', (e) => {
        if (isTerrainDrawing(map) || skipBasin.current) return;
        const box: [[number, number], [number, number]] = [[e.point.x - 4, e.point.y - 4], [e.point.x + 4, e.point.y + 4]];
        const covering = [ECHO_LAYER_ID, HUC_FILL_ID, 'hydro-plants-layer', 'data-centers-context', 'water-lakes-fill', 'water-rivers-hit']
          .filter((id) => map.getLayer(id) && map.getLayoutProperty(id, 'visibility') !== 'none');
        if (covering.length && map.queryRenderedFeatures(box, { layers: covering }).length) return;
        if (e.features && e.features[0]) {
          setSelectedBasin(e.features[0].properties);
        }
      });
      
      map.on('mousemove', 'data-centers-context', (e) => {
        if (e.features && e.features[0]) {
          map.getCanvas().style.cursor = 'pointer';
          setHoverInfo({
            x: e.point.x,
            y: e.point.y,
            feature: e.features[0].properties
          });
        }
      });

      map.on('mouseleave', 'data-centers-context', () => {
        map.getCanvas().style.cursor = '';
        setHoverInfo(null);
      });
    });

    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!mapRef.current) return;
    const map = mapRef.current;
    
    if (map.style && map.getLayer('water-stress-fill')) {
      map.setLayoutProperty('water-stress-fill', 'visibility', filters.showBws ? 'visible' : 'none');
      map.setPaintProperty('water-stress-fill', 'fill-opacity', [
        'match',
        ['get', 'bws_label'],
        filters.bands, 0.65,
        0.1
      ]);
    }
    
    if (map.style && map.getLayer('data-centers-context')) {
      map.setLayoutProperty('data-centers-context', 'visibility', filters.showDataCenters ? 'visible' : 'none');
    }

    if (map.style) {
      const waterVis = filters.showWaterBodies ? 'visible' : 'none';
      if (map.getLayer('hydro-plants-layer')) map.setLayoutProperty('hydro-plants-layer', 'visibility', filters.showHydro ? 'visible' : 'none');
      [...WATER_LAYER_IDS, 'water-rivers-hit'].forEach(id => {
        if (map.getLayer(id)) {
          map.setLayoutProperty(id, 'visibility', waterVis);
        }
      });
      pollutionRef.current?.setVisibility({
        watersheds: filters.showImpaired,
        violations: filters.showViolations,
        draftIndex: filters.shadeDraftIndex,
      });
    }
  }, [filters]);

  useTerrainCamera(mapRef, mapReady, mode3d);

  return (
    <MapLayoutShell>
      <div ref={mapContainer} className="absolute inset-0 w-full h-full" />
      <MapShortcuts mapRef={mapRef} mode3d={mode3d} setMode3d={setMode3d} />
      <View3dToggle on={mode3d} onChange={setMode3d} besidePanel />
      <NorthReset mapRef={mapRef} active={mode3d} besidePanel />
      {mode3d && (
        <React.Suspense fallback={<DockSkeleton />}>
          <TerrainStudio mapRef={mapRef} active={mode3d} besidePanel />
        </React.Suspense>
      )}
      {mapError && (
        <div className="absolute left-20 bottom-6 z-20 max-w-md px-3 py-2 text-sm" style={{ background: '#1a1212', color: '#f3d2d2', border: '1px solid #5c2a2a' }}>
          Map unavailable: {mapError}
        </div>
      )}
      
      {hoverInfo && !inspected?.pinned && (
        <InfoCard
          inspected={buildDataCenterCard(hoverInfo.feature, { lngLat: [0, 0], screenPoint: { x: hoverInfo.x, y: hoverInfo.y }, pinned: false })}
          mapWidth={mapSize.width - 278} mapHeight={mapSize.height} onClose={() => setHoverInfo(null)} />
      )}

      {inspected && (
        <InfoCard inspected={inspected} mapWidth={mapSize.width - 278} mapHeight={mapSize.height}
          onClose={() => { waterReq.current++; setInspected(null); }} />
      )}

      {phone && !panelOpen && (
        <PhoneLauncher onClick={() => { setPanelOpen(true); announceLegendSheet('water'); }} />
      )}
      {phone && panelOpen && <PhoneSheetBackdrop onClose={closePanel} />}
      {/* RIGHT PANEL / DETAIL PANEL. Closed on phones until Layers is tapped. */}
      {(panelOpen || !phone) && (
      <div className={phone
        ? 'tpl-filter-panel is-phone-sheet bg-[#111] flex flex-col overflow-y-auto'
        : 'tpl-filter-panel absolute right-0 top-0 w-[278px] bg-[#111] border-l border-[#333] flex flex-col h-full z-20 overflow-y-auto'}>
        {phone && <PhoneSheetBar onClose={closePanel} />}
        {selectedBasin ? (
          <div className="p-6 pt-20 relative">
            <button 
              onClick={() => setSelectedBasin(null)}
              className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.2em] text-[var(--gt-text-muted)] hover:text-white mb-6 transition-colors"
            >
              <ArrowLeft size={18} /> BACK TO FILTERS
            </button>
            <button
              onClick={() => setSelectedBasin(null)}
              className="absolute top-6 right-6 text-[var(--gt-text-muted)] hover:text-white transition-colors"
              aria-label="Close panel"
            >
              <X size={16} />
            </button>
            
            <h2 className="text-2xl font-bold uppercase tracking-tight text-[var(--gt-text)] mb-1">{selectedBasin.basin_name}</h2>
            <p className="text-[10px] font-bold text-[var(--gt-text-muted)] tracking-widest mb-4">HUC6 · {String(selectedBasin.huc6_code).replace('HUC6-', '')}</p>
            
            <div className="inline-block px-2 py-1 bg-[#222] border border-[#333] text-[10px] font-bold uppercase tracking-widest mb-6">
               Stress: <span className={
                 selectedBasin.bws_label === 'Extremely High' || selectedBasin.bws_label === 'High' ? 'text-[#C4522A]' : 
                 selectedBasin.bws_label === 'Medium' ? 'text-[#8C7D52]' : 'text-[#4A6178]'
               }>{selectedBasin.bws_label}</span>
            </div>

            <div className="space-y-4 mb-8">
              <div>
                <p className="text-[10px] text-[var(--gt-text-muted)] uppercase tracking-wider mb-1">Stress Score (Raw)</p>
                <p className="font-bold">{selectedBasin.bws_raw}%</p>
              </div>
              <div>
                <p className="text-[10px] text-[var(--gt-text-muted)] uppercase tracking-wider mb-1">Depletion Score</p>
                <p className="font-bold">{selectedBasin.bwd_score}</p>
              </div>
              <div>
                <p className="text-[10px] text-[var(--gt-text-muted)] uppercase tracking-wider mb-1">STATES</p>
                <p className="font-bold text-sm tracking-wide">
                  {(() => {
                    try {
                      const statesStr = selectedBasin.states_covered;
                      const states = typeof statesStr === 'string' && statesStr.startsWith('[') ? JSON.parse(statesStr) : statesStr ? [statesStr] : [];
                      if (!Array.isArray(states) || states.length === 0) return statesStr || 'N/A';
                      if (states.length <= 5) return states.join(' · ');
                      return states.slice(0, 4).join(' · ') + ' · +' + (states.length - 4) + ' more';
                    } catch {
                      return selectedBasin.states_covered;
                    }
                  })()}
                </p>
              </div>
            </div>

            <div>
              <p className="border-b border-[#333] pb-2 text-[10px] font-bold text-[var(--gt-text-muted)] uppercase tracking-wider mb-3">Hydro in Basin · EIA-860</p>
              {!basinHydro ? <p className="text-[10px] text-[var(--gt-text-muted)] mb-6">Loading hydro plants…</p> : (
                <div className="mb-6">
                  <p className="text-sm font-bold mb-2">{basinHydro.list.length} plants · {fmtMW(basinHydro.mw)}{basinHydro.ps ? ` + ${fmtMW(basinHydro.ps)} pumped storage` : ''}</p>
                  {basinHydro.list.slice(0, 6).map((h: any) => (
                    <div key={h[0]} className="flex justify-between gap-2 text-[11px] py-1 border-b border-[#222]">
                      <span className="truncate text-[var(--gt-text-muted)]">{h[1]}</span>
                      <span className="font-bold text-white whitespace-nowrap">{fmtMW((h[2] || 0) + (h[3] || 0))}</span>
                    </div>
                  ))}
                  {basinHydro.list.length > 6 && <p className="text-[10px] text-[var(--gt-text-muted)] mt-1">+{basinHydro.list.length - 6} more</p>}
                  <p className="text-[9px] text-[var(--gt-text-faint)] uppercase tracking-wider mt-2">Plants with Hydro_MW or pumped-storage MW in EIA-860/860M, located inside this HUC6 polygon</p>
                </div>
              )}
              <p className="border-b border-[#333] pb-2 text-[10px] font-bold text-[var(--gt-text-muted)] uppercase tracking-wider mb-4">Facilities in Basin</p>
              {facilitiesData?.features.filter((f: any) => {
                 try {
                   const states = JSON.parse(selectedBasin.states_covered || '[]');
                   return states.includes(f.properties.state);
                 } catch { return false; }
              }).map((f: any, i: number) => (
                 <Link key={i} to={`/ground-truth/map?facility=${f.properties.slug}`} className="block p-3 border border-[#333] hover:border-[#555] mb-2 bg-[#222]">
                   <p className="text-xs font-bold uppercase tracking-wider text-white mb-1 truncate">{f.properties.name}</p>
                   <p className="text-[10px] text-[var(--gt-text-muted)] uppercase">{f.properties.operator} • {f.properties.status}</p>
                 </Link>
              ))}
            </div>
            
            <div className="text-[10px] text-slate-400 uppercase tracking-widest mt-8 py-4 border-t border-[#333]">
              WRI Aqueduct 4.0 · HUC6 · Baseline Water Stress
            </div>
          </div>
        ) : (
          <div className="p-4 flex flex-col gap-6">
            <HeaderStats {...stats} />
            <PollutionPanel
              toggles={{ showImpaired: filters.showImpaired, showViolations: filters.showViolations, shadeDraftIndex: filters.shadeDraftIndex }}
              onChange={(next) => setFilters({ ...filters, ...next })}
              loadStatus={pollutionStatus}
            />
            <div className="border border-[#333] bg-[#111]">
              <div className="bg-[#1A1A1A] p-3 text-[10px] font-bold uppercase tracking-[0.2em] text-[#888]">
                Group: Water Stress
              </div>
              <div className="p-4 space-y-4">
                <label className="flex items-center justify-between cursor-pointer">
                  <span className="text-xs font-bold uppercase tracking-wider text-white">Baseline Water Stress</span>
                  <input type="checkbox" checked={filters.showBws} onChange={e => setFilters({...filters, showBws: e.target.checked})} className="accent-[#C4823A]" />
                </label>
                
                <div className="space-y-2 pt-2 border-t border-[#333]">
                  <div className="flex items-center gap-3">
                    <div className="w-3 h-3" style={{backgroundColor: '#2C4A5E'}} />
                    <span className="text-[10px] font-bold text-[#888] uppercase tracking-widest">LOW</span>
                  </div>
                  <div className="flex items-center gap-3">
                    <div className="w-3 h-3" style={{backgroundColor: '#4A6178'}} />
                    <span className="text-[10px] font-bold text-[#888] uppercase tracking-widest">LOW-MED</span>
                  </div>
                  <div className="flex items-center gap-3">
                    <div className="w-3 h-3" style={{backgroundColor: '#8C7D52'}} />
                    <span className="text-[10px] font-bold text-[#888] uppercase tracking-widest">MEDIUM</span>
                  </div>
                  <div className="flex items-center gap-3">
                    <div className="w-3 h-3" style={{backgroundColor: '#C4823A'}} />
                    <span className="text-[10px] font-bold text-[#888] uppercase tracking-widest">HIGH</span>
                  </div>
                  <div className="flex items-center gap-3">
                    <div className="w-3 h-3" style={{backgroundColor: '#C4522A'}} />
                    <span className="text-[10px] font-bold text-[#888] uppercase tracking-widest">EXTREME</span>
                  </div>
                  <div className="flex items-center gap-3">
                    <div className="w-3 h-3" style={{backgroundColor: '#444444'}} />
                    <span className="text-[10px] font-bold text-[#888] uppercase tracking-widest">UNKNOWN (PENDING DATA)</span>
                  </div>
                </div>
              </div>
            </div>

            <div className="border border-[#333] bg-[#111]">
              <div className="bg-[#1A1A1A] p-3 text-[10px] font-bold uppercase tracking-[0.2em] text-[#888]">
                Group: Context
              </div>
              <div className="p-4 space-y-3 relative">
                <label className="flex items-center justify-between cursor-pointer">
                  <span className="text-xs font-bold uppercase tracking-wider text-white">Data Centers</span>
                  <input type="checkbox" checked={filters.showDataCenters} onChange={e => setFilters({...filters, showDataCenters: e.target.checked})} className="accent-[#C4823A]" />
                </label>
                
                <label className="flex items-center justify-between cursor-pointer group">
                  <span className="flex flex-col">
                    <span className="text-xs font-bold uppercase tracking-wider text-white">Rivers & Lakes</span>
                    <span className="text-[9px] text-[#888] tracking-widest uppercase mt-0.5">Natural Earth</span>
                  </span>
                  <input type="checkbox" checked={filters.showWaterBodies} onChange={e => setFilters({...filters, showWaterBodies: e.target.checked})} className="accent-[#3A6178]" />
                </label>

                <label className="flex items-center justify-between cursor-pointer group">
                  <span className="flex flex-col">
                    <span className="text-xs font-bold uppercase tracking-wider text-white">Hydro Plants</span>
                    <span className="text-[9px] text-[#888] tracking-widest uppercase mt-0.5">EIA-860 · sized by MW</span>
                  </span>
                  <input type="checkbox" checked={filters.showHydro} onChange={e => setFilters({...filters, showHydro: e.target.checked})} className="accent-[#1BBCA9]" />
                </label>
                
                <label className="flex items-center justify-between cursor-not-allowed opacity-50">
                  <span className="flex flex-col">
                    <span className="text-xs font-bold uppercase tracking-wider text-white">Aquifers</span>
                    <span className="text-[9px] text-[#888] tracking-widest uppercase mt-0.5">Coming soon</span>
                  </span>
                  <input type="checkbox" disabled />
                </label>
                
                <label className="flex items-center justify-between cursor-not-allowed opacity-50">
                  <span className="flex flex-col">
                    <span className="text-xs font-bold uppercase tracking-wider text-white">Drought Monitor</span>
                    <span className="text-[9px] text-[#888] tracking-widest uppercase mt-0.5">Coming soon</span>
                  </span>
                  <input type="checkbox" disabled />
                </label>
              </div>
            </div>

          </div>
        )}
      </div>
      )}

    </MapLayoutShell>
  );
}
