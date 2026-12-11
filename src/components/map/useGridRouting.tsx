import React, { useEffect, useRef, useState } from 'react';
import { loadGridGraph, traceRoutes, nodesForLine, nodeForSubstation, edgeIndex, routeGeoJSON, fmtMW, type GridGraph, type RouteResult, type RoutePath } from '../../lib/gridGraph';
import { fuelColor } from '../../lib/cardModels';
import { routeFitPadding, loadPlacement, isPhoneWidth, useCardPlacement } from '../../lib/cardDock';
import './backFeature.css';

export const ROUTE_COLORS = { largest: '#FFC531', start: '#FF4FD8' };
export type RouteSelection = { type: 'transmission' | 'substation'; props: any; lngLat?: [number, number] } | null;
type RouteState = { status: 'idle' | 'loading' | 'ok' | 'error'; result?: RouteResult; msg?: string; ms?: number };

const ROUTE_LAYERS = ['route-chord-largest', 'route-chord-start', 'route-tx-largest-glow', 'route-tx-largest', 'route-tx-start-glow', 'route-tx-start', 'route-plants-ring', 'route-plants-label'];

type SavedView = {
  center: [number, number];
  zoom: number;
  bearing: number;
  pitch: number;
  label: string;
};

/**
 * Click-to-route: when a transmission line or substation is selected, trace (approximate) grid paths to
 *   - the starting plant  = nearest generator by line-km (where power most likely enters near this element)
 *   - the largest plant   = highest-MW generator reachable within `radius` km of network distance
 * and highlight both on the map. Works with the shared HIFLD vector tiles (source 'tpl-power-tiles').
 */
export function useGridRouting(mapRef: React.MutableRefObject<any>, selection: RouteSelection, ready: boolean, txSourceLayer = 'transmission') {
  const [radius, setRadius] = useState(300);
  const [route, setRoute] = useState<RouteState>({ status: 'idle' });
  const graphRef = useRef<GridGraph | null>(null);
  const savedView = useRef<SavedView | null>(null);
  const [showBack, setShowBack] = useState(false);
  const [placement] = useCardPlacement();
  // Bumped when the card is docked / moved, so the route re-fits clear of the card.
  const [dockTick, setDockTick] = useState(0);
  useEffect(() => {
    const h = () => setDockTick(t => t + 1);
    window.addEventListener('tpl-card-dock-change', h);
    return () => window.removeEventListener('tpl-card-dock-change', h);
  }, []);

  // Capture the camera on the clicked feature before the async path fit zooms out.
  useEffect(() => {
    const map = mapRef.current;
    if (!selection || !map) {
      savedView.current = null;
      setShowBack(false);
      return;
    }
    const center = map.getCenter();
    savedView.current = {
      center: selection.lngLat ?? [center.lng, center.lat],
      zoom: map.getZoom(),
      bearing: map.getBearing(),
      pitch: map.getPitch(),
      label: selection.type === 'transmission' ? 'line' : 'substation',
    };
    setShowBack(false);
  }, [selection, ready, mapRef]);

  useEffect(() => {
    if (!selection) { setRoute({ status: 'idle' }); return; }
    let cancelled = false;
    setRoute({ status: 'loading' });
    loadGridGraph().then(g => {
      if (cancelled) return;
      graphRef.current = g;
      let sources: number[] = []; let initialEdge: number | undefined;
      if (selection.type === 'transmission') {
        initialEdge = edgeIndex(g, selection.props?.OBJECTID);
        if (initialEdge !== undefined) sources = nodesForLine(g, selection.props.OBJECTID);
      } else {
        const n = nodeForSubstation(g, selection.props?.OBJECTID, selection.lngLat);
        if (n !== null) sources = [n];
      }
      if (!sources.length) { setRoute({ status: 'error', msg: 'Not connected in the routing graph (no ≥69 kV line end within 600 m).' }); return; }
      const t0 = performance.now();
      const result = traceRoutes(g, sources, radius, initialEdge);
      setRoute({ status: 'ok', result, ms: Math.round(performance.now() - t0) });
    }).catch(err => { if (!cancelled) setRoute({ status: 'error', msg: 'Routing graph failed to load: ' + String(err?.message || err) }); });
    return () => { cancelled = true; };
  }, [selection, radius]);

  // Draw / clear the route layers
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || !map.getSource('tpl-power-tiles')) return;
    const g = graphRef.current;
    const fc: any = route.status === 'ok' && g && route.result ? routeGeoJSON(g, route.result) : { type: 'FeatureCollection', features: [] };
    if (!map.getSource('route-geo')) map.addSource('route-geo', { type: 'geojson', data: fc });
    else map.getSource('route-geo').setData(fc);
    const lineW = (base: number): any => ['interpolate', ['linear'], ['zoom'], 3, base, 6, base * 1.5, 9, base * 2.2, 12, base * 3];
    const addTx = (id: string, color: string, glow: boolean) => {
      if (map.getLayer(id)) return;
      map.addLayer({ id, type: 'line', source: 'tpl-power-tiles', 'source-layer': txSourceLayer, filter: ['in', ['get', 'OBJECTID'], ['literal', []]],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: glow ? { 'line-color': color, 'line-width': lineW(5), 'line-blur': 6, 'line-opacity': 0.55 } : { 'line-color': color, 'line-width': lineW(1.6), 'line-opacity': 1 } });
    };
    const addChord = (id: string, role: string, color: string) => {
      if (map.getLayer(id)) return;
      map.addLayer({ id, type: 'line', source: 'route-geo', filter: ['all', ['==', ['geometry-type'], 'LineString'], ['==', ['get', 'role'], role]],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': color, 'line-width': lineW(1.1), 'line-opacity': 0.55, 'line-dasharray': [2, 2] } });
    };
    addChord('route-chord-largest', 'largest', ROUTE_COLORS.largest);
    addChord('route-chord-start', 'start', ROUTE_COLORS.start);
    addTx('route-tx-largest-glow', ROUTE_COLORS.largest, true); addTx('route-tx-largest', ROUTE_COLORS.largest, false);
    addTx('route-tx-start-glow', ROUTE_COLORS.start, true); addTx('route-tx-start', ROUTE_COLORS.start, false);
    if (!map.getLayer('route-plants-ring')) map.addLayer({ id: 'route-plants-ring', type: 'circle', source: 'route-geo', filter: ['==', ['geometry-type'], 'Point'],
      paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 3, 7, 9, 14], 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-width': 2.5,
        'circle-stroke-color': ['match', ['get', 'role'], 'largest', ROUTE_COLORS.largest, ROUTE_COLORS.start] } });
    if (!map.getLayer('route-plants-label')) map.addLayer({ id: 'route-plants-label', type: 'symbol', source: 'route-geo', filter: ['==', ['geometry-type'], 'Point'],
      layout: { 'text-field': ['get', 'label'], 'text-font': ['Noto Sans Regular'], 'text-size': 12, 'text-offset': [0, 1.4], 'text-anchor': 'top', 'text-allow-overlap': true },
      paint: { 'text-color': ['match', ['get', 'role'], 'largest', ROUTE_COLORS.largest, ROUTE_COLORS.start], 'text-halo-color': '#000', 'text-halo-width': 1.5 } });
    const ids = (p?: RoutePath | null) => ['in', ['get', 'OBJECTID'], ['literal', p ? p.lineOids : []]];
    const r = route.status === 'ok' ? route.result : undefined;
    map.setFilter('route-tx-largest-glow', ids(r?.largest)); map.setFilter('route-tx-largest', ids(r?.largest));
    map.setFilter('route-tx-start-glow', ids(r?.start)); map.setFilter('route-tx-start', ids(r?.start));
    ROUTE_LAYERS.forEach(id => map.getLayer(id) && map.moveLayer(id));
    // Zoom out just enough to show both routes
    if (r && fc.features.length) {
      const pts: number[][] = fc.features.flatMap((f: any) => f.geometry.type === 'Point' ? [f.geometry.coordinates] : f.geometry.coordinates);
      // keep both routes clear of the right-hand layer panel (~360 px) and the card
      const W = map.getContainer().clientWidth, H = map.getContainer().clientHeight;
      // padding unchanged unless the pinned card was docked/moved by the user; then keep the route clear of it
      void dockTick;
      const pad = loadPlacement().dock === 'auto' && !isPhoneWidth()
        ? { top: 70, bottom: 70, left: 80, right: Math.min(380, W * 0.35) }
        : routeFitPadding(map);
      if (pts.some(p => { const q = map.project(p as any); return q.x < pad.left || q.y < pad.top || q.x > W - pad.right || q.y > H - pad.bottom; })) {
        const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
        map.fitBounds([[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]], { padding: pad, maxZoom: map.getZoom(), duration: 900, pitch: map.getPitch(), bearing: map.getBearing() });
        if (savedView.current) setShowBack(true);
      }
    }
  }, [route, ready, dockTick, placement.dock, placement.x, placement.y, placement.sheetH]);

  const flyTo = (p: RoutePath) => {
    mapRef.current?.flyTo({ center: [p.plant.lon, p.plant.lat], zoom: Math.max(mapRef.current.getZoom(), 8), pitch: mapRef.current.getPitch(), bearing: mapRef.current.getBearing(), duration: 900 });
    if (savedView.current) setShowBack(true);
  };

  const backToFeature = () => {
    const saved = savedView.current;
    const map = mapRef.current;
    if (!saved || !map) return;
    map.flyTo({ center: saved.center, zoom: saved.zoom, bearing: saved.bearing, pitch: saved.pitch, duration: 900 });
    setShowBack(false);
  };

  const backControl = showBack && savedView.current ? (
    <button type="button" className="tpl-back-feature" onClick={backToFeature}>
      Back to {savedView.current.label}
    </button>
  ) : null;

  const panel = selection ? (
    <div className="tpl-ogw-route">
      <div className="tpl-ogw-section-title">Power path · approximate</div>
      {route.status === 'loading' && (
        <div className="tpl-skel" aria-busy="true" aria-label="Tracing connected lines"><span /><span /></div>
      )}
      {route.status === 'error' && <div className="tpl-ogw-note">{route.msg}</div>}
      {route.status === 'ok' && route.result && (<>
        {selection.type === 'transmission' && graphRef.current && (() => { const e = edgeIndex(graphRef.current!, selection.props?.OBJECTID); return e !== undefined ? <div className="tpl-ogw-note">This line: {graphRef.current!.edgeKm[e].toFixed(1)} km (HIFLD geometry)</div> : null; })()}
        {([['start', 'Starting plant · nearest by line-km'], ['largest', `Largest plant within ${route.result.radiusKm} km`]] as const).map(([role, label]) => {
          const p = route.result![role];
          return (
            <div className="tpl-ogw-route-row" key={role} onClick={() => p && flyTo(p)}>
              <span className="tpl-ogw-swatch" style={{ background: ROUTE_COLORS[role], color: ROUTE_COLORS[role] }} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="tpl-ogw-label" style={{ fontSize: 10, letterSpacing: '.08em', textTransform: 'uppercase', color: '#64748b' }}>{label}</div>
                {p ? (<>
                  <div className="tpl-ogw-item-top"><span className="tpl-ogw-item-name" style={{ color: '#e2e8f0' }}>{p.plant.name}</span><span className="tpl-ogw-item-val">{fmtMW(p.plant.mw)}</span></div>
                  <div className="tpl-ogw-item-sub"><span className="tpl-ogw-dot" style={{ background: fuelColor(p.plant.type) }} />{p.plant.type} · {p.km > 0 ? `${p.km} km of line · ${p.hops} segment${p.hops === 1 ? '' : 's'}` : 'tied in at this element'}{p.plant.attachKm > 3 ? ` · plant ~${p.plant.attachKm} km off-grid-node` : ''}</div>
                </>) : <div className="tpl-ogw-note">No plant reached within {route.result!.radiusKm} km.</div>}
              </div>
            </div>
          );
        })}
        <div className="tpl-ogw-radius">
          {[100, 300, 600, 1200].map(r => <button key={r} className={r === radius ? 'on' : ''} onClick={() => setRadius(r)}>{r} km</button>)}
        </div>
        <div className="tpl-ogw-note">{route.result.plantsReached.toLocaleString()} plants ({fmtMW(route.result.reachedMW)}) reachable within {route.result.radiusKm} km · {route.ms} ms. Paths follow line geometry, not real power flow.</div>
      </>)}
    </div>
  ) : null;

  return { route, radius, setRadius, panel, backControl };
}
