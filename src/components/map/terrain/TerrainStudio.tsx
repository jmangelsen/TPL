import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from 'react';
import { setXray, subscribeXray, XRAY_DISCLAIMER, XRAY_LEGEND, XRAY_MODE_LABEL, xrayOn } from '../../../lib/map/xray';
import type { GeoJSONSource, Map } from 'maplibre-gl';
import type { FeatureCollection } from 'geojson';
import { Layers, Mountain, PanelRightClose, PanelRightOpen, Ruler, Sun, Type } from 'lucide-react';
import { syncImagery, type BasemapMode } from '../basemap/imagery';
import { analyzeTerrain } from '../../../lib/terrain/analysisClient';
import { TERRAIN_SOURCE_ID, ensureTerrainSource } from '../../../lib/terrain/dem';
import { sampleSeatingTerrain } from '../../../lib/terrain/drawnElevation';
import {
  areaStats,
  aspectDegrees,
  haversineMeters,
  metersToFeet,
  offsetMeters,
  pointInRing,
  profileFromElevations,
  profileStats,
  resampleLine,
  slopeBand,
  slopePercentFromNeighbors,
  terrariumCellMeters,
  type AreaStats,
  type ProfileSample,
} from '../../../lib/terrain/analysis';
import { contourGeoJSON } from '../../../lib/terrain/contours';
import { shadePixels } from '../../../lib/terrain/shade';
import { cachedTrueElevation } from '../../../lib/terrain/sampleCache';
import { elevationMeters } from '../../../lib/terrain/elevation';
import { getLampStatus, lampStatusText, subscribeLampStatus } from '../../../lib/terrain/nightPointLayer';
import { clampReliefSlider } from '../../../lib/terrain/analysis';
import { DEFAULT_EXAGGERATION, MAX_EXAGGERATION, MIN_EXAGGERATION, setCloseInExaggeration, syncBuildings, syncMeshExaggeration } from '../../../lib/terrain/mode3d';
import { forgetSavedRelief } from '../../../lib/terrain/relief';
import { cameraSun, daylightOpen, getLighting, setLighting, subscribeLighting } from '../../../lib/terrain/lighting';
import { orbitBy, resetOrbit, setTerrainDrawing, zoomBy } from '../../../lib/terrain/navigate';
import { readContours, subscribeContours, writeContours } from '../../../lib/terrain/uiBus';
import './terrain.css';

const CONTOUR_SRC = 'tpl-contour';
const SHADE_SRC = 'tpl-shade';
const DRAW_SRC = 'tpl-terrain-draw';
const INTERVALS = [10, 20, 50, 100];

type Shade = 'off' | 'slope' | 'aspect';
type Tool = 'none' | 'profile' | 'area';

const SLOPE_RGBA: { max: number; color: [number, number, number, number] }[] = [
  { max: 2, color: [70, 150, 104, 150] },
  { max: 5, color: [196, 184, 72, 165] },
  { max: 10, color: [214, 146, 48, 175] },
  { max: 15, color: [196, 84, 42, 185] },
  { max: Infinity, color: [150, 36, 52, 195] },
];

function fmtM(m: number): string {
  const feet = Math.round(metersToFeet(m));
  return `${Math.round(m).toLocaleString('en-US')} m · ${feet.toLocaleString('en-US')} ft`;
}

function fmtDeg(lng: number, lat: number): string {
  const ns = lat >= 0 ? 'N' : 'S';
  const ew = lng >= 0 ? 'E' : 'W';
  return `${Math.abs(lat).toFixed(4)}° ${ns}, ${Math.abs(lng).toFixed(4)}° ${ew}`;
}

function trueZ(map: Map, lng: number, lat: number): number | null {
  return cachedTrueElevation(map, lng, lat);
}

function remembered(key: string, fallback: boolean): boolean {
  try {
    const value = localStorage.getItem(key);
    if (value === 'on') return true;
    if (value === 'off') return false;
  } catch { /* private mode */ }
  return fallback;
}

function remember(key: string, on: boolean): void {
  try { localStorage.setItem(key, on ? 'on' : 'off'); } catch { /* private mode */ }
}

type DockTab = 'terrain' | 'analysis' | 'lighting' | 'layers';

function beforeGrid(map: Map): string | undefined {
  const ids = ['tx-glow-69-99', 'tx-69-99', 'context-transmission-glow', 'context-transmission-layer', 'water-rivers-hit', 'gt-markers'];
  for (const id of ids) if (map.getLayer(id)) return id;
  return undefined;
}

type Grid = { values: number[][]; origin: [number, number]; cellM: number; pitch: number };

function buildGrid(map: Map): Grid | null {
  const zoom = map.getZoom();
  const center = map.getCenter();
  // Disk around the camera. getBounds() at a high pitch reaches the horizon and
  // stretches one image into huge rectangular cells.
  const radiusM = Math.min(28_000, Math.max(6_000, 160_000 / 2 ** (zoom - 9)));
  const cols = 48;
  const cellM = (radiusM * 2) / (cols - 1);
  const origin = offsetMeters(center.lng, center.lat, -radiusM, radiusM);
  const values: number[][] = [];
  let missed = 0;
  const cells = cols * cols;
  for (let r = 0; r < cols; r++) {
    const row: number[] = [];
    for (let c = 0; c < cols; c++) {
      const [lng, lat] = offsetMeters(origin[0], origin[1], c * cellM, -r * cellM);
      const z = trueZ(map, lng, lat);
      if (z == null) missed += 1;
      row.push(z ?? Number.NaN);
      if (missed > cells * 0.35) return null;
    }
    values.push(row);
  }
  return { values, origin, cellM, pitch: map.getPitch() };
}

function slopeAt(map: Map, lng: number, lat: number): { slope: number; aspect: number | null } | null {
  const cell = Math.max(40, terrariumCellMeters(map.getZoom(), lat) * 2);
  const east = trueZ(map, ...offsetMeters(lng, lat, cell, 0));
  const west = trueZ(map, ...offsetMeters(lng, lat, -cell, 0));
  const north = trueZ(map, ...offsetMeters(lng, lat, 0, cell));
  const south = trueZ(map, ...offsetMeters(lng, lat, 0, -cell));
  if (east == null || west == null || north == null || south == null) return null;
  return {
    slope: slopePercentFromNeighbors(east, west, north, south, cell),
    aspect: aspectDegrees(east, west, north, south),
  };
}

function measureArea(map: Map, ring: [number, number][]): AreaStats {
  let west = Infinity, east = -Infinity, south = Infinity, north = -Infinity;
  for (const [lng, lat] of ring) {
    west = Math.min(west, lng); east = Math.max(east, lng);
    south = Math.min(south, lat); north = Math.max(north, lat);
  }
  const widthM = haversineMeters([west, (south + north) / 2], [east, (south + north) / 2]);
  const heightM = haversineMeters([west, south], [west, north]);
  const step = Math.max(terrariumCellMeters(map.getZoom(), (south + north) / 2), Math.sqrt((widthM * heightM) / 600));
  const cells: { elevationM: number; slopePct: number }[] = [];
  for (let y = 0; y < heightM; y += step) {
    for (let x = 0; x < widthM; x += step) {
      const [lng, lat] = offsetMeters(west, south, x, y);
      if (!pointInRing(lng, lat, ring)) continue;
      const elevation = trueZ(map, lng, lat);
      const slope = slopeAt(map, lng, lat);
      if (elevation == null || !slope) continue;
      cells.push({ elevationM: elevation, slopePct: slope.slope });
      if (cells.length > 800) break;
    }
    if (cells.length > 800) break;
  }
  return areaStats(cells, step * step);
}

function lineCoordinates(map: Map, objectId: number): [number, number][] | null {
  if (!map.getSource('tpl-power-tiles')) return null;
  const feats = map.querySourceFeatures('tpl-power-tiles', {
    sourceLayer: 'transmission',
    filter: ['==', ['get', 'OBJECTID'], objectId],
  });
  for (const feature of feats) {
    const geometry = feature.geometry;
    if (geometry.type === 'LineString') return geometry.coordinates as [number, number][];
    if (geometry.type === 'MultiLineString' && geometry.coordinates[0]) return geometry.coordinates[0] as [number, number][];
  }
  return null;
}

function ProfileChart({ samples }: { samples: ProfileSample[] }) {
  if (samples.length < 2) return null;
  const w = 252;
  const h = 92;
  const pad = 6;
  const min = Math.min(...samples.map((s) => s.elevationM));
  const max = Math.max(...samples.map((s) => s.elevationM));
  const dist = samples[samples.length - 1].distanceM || 1;
  const span = Math.max(1, max - min);
  const d = samples.map((s, i) => {
    const x = pad + (s.distanceM / dist) * (w - pad * 2);
    const y = pad + (1 - (s.elevationM - min) / span) * (h - pad * 2);
    return `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(' ');
  return (
    <svg className="tpl-terrain-chart" viewBox={`0 0 ${w} ${h}`} role="img" aria-label="Elevation profile">
      <path d={d} fill="none" stroke="#3de8d0" strokeWidth="1.6" />
    </svg>
  );
}

export default function TerrainStudio({
  mapRef,
  active,
  besidePanel = false,
  selectedLngLat = null,
  selectedLineId = null,
  analysisColumns = false,
  onAnalysisColumns,
  routePanel = null,
  basemap,
  onBasemap,
}: {
  mapRef: RefObject<Map | null>;
  active: boolean;
  besidePanel?: boolean;
  selectedLngLat?: [number, number] | null;
  selectedLineId?: number | null;
  analysisColumns?: boolean;
  onAnalysisColumns?: (on: boolean) => void;
  routePanel?: ReactNode;
  basemap?: BasemapMode;
  onBasemap?: (mode: BasemapMode) => void;
}) {
  const [exaggeration, setExaggeration] = useState(DEFAULT_EXAGGERATION);
  const [meshTick, setMeshTick] = useState(0);
  const [meshEx, setMeshEx] = useState(DEFAULT_EXAGGERATION);
  const [terrainStatus, setTerrainStatus] = useState<'loading' | 'on' | 'failed'>('loading');
  const [intervalFt, setIntervalFt] = useState(50);
  const [contours, setContours] = useState(readContours);
  const [tab, setTab] = useState<DockTab>('terrain');
  const [collapsed, setCollapsed] = useState(() => {
    if (typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches) return true;
    return remembered('tpl.dock.collapsed', false);
  });
  const [touch, setTouch] = useState(false);
  const [compact, setCompact] = useState(() => remembered('tpl.dock.compact', false));
  const [buildingsOn, setBuildingsOn] = useState(true);
  const [localBasemap, setLocalBasemap] = useState<BasemapMode>(basemap ?? 'map');
  const light = useSyncExternalStore(subscribeLighting, getLighting, getLighting);
  const xray = useSyncExternalStore(subscribeXray, xrayOn, () => false);
  const lamps = useSyncExternalStore(subscribeLampStatus, getLampStatus, getLampStatus);
  const [shade, setShade] = useState<Shade>('off');
  const [tool, setTool] = useState<Tool>('none');
  const [viewZoom, setViewZoom] = useState(13);
  const [contourCount, setContourCount] = useState<number | null>(null);
  const [points, setPoints] = useState<[number, number][]>([]);
  const [profile, setProfile] = useState<ProfileSample[] | null>(null);
  const [area, setArea] = useState<AreaStats | null>(null);
  const [areaRing, setAreaRing] = useState<[number, number][] | null>(null);
  const [readout, setReadout] = useState<string>('');
  const [note, setNote] = useState('');
  const cursor = useRef<[number, number] | null>(null);
  const readoutRef = useRef('');
  const pointsRef = useRef(points);
  pointsRef.current = points;

  useEffect(() => subscribeContours(() => setContours(readContours())), []);
  useEffect(() => {
    try {
      const next = forgetSavedRelief(window.localStorage, window.location.href);
      const here = `${window.location.pathname}${window.location.search}${window.location.hash}`;
      if (next && next !== here) window.history.replaceState(null, '', next);
    } catch { /* private mode */ }
    setExaggeration(DEFAULT_EXAGGERATION);
  }, []);
  useEffect(() => {
    const media = window.matchMedia('(pointer: coarse)');
    const apply = () => setTouch(media.matches);
    apply();
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !active) return;
    try { syncBuildings(map, buildingsOn); } catch { /* buildings are optional */ }
  }, [mapRef, active, buildingsOn]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !active) {
      const timer = window.setTimeout(() => setMeshTick((n) => n + 1), 400);
      return () => window.clearTimeout(timer);
    }
    const applyMesh = () => {
      try {
        if (!ensureTerrainSource(map)) {
          if (map.getTerrain()) setTerrainStatus('on');
          return !!map.getTerrain();
        }
        setCloseInExaggeration(map, exaggeration);
        setMeshEx(syncMeshExaggeration(map, true));
        if (map.getTerrain()) setTerrainStatus('on');
        return !!map.getTerrain();
      } catch (err) {
        console.warn('[terrain] studio mesh', err);
        return false;
      }
    };
    if (!applyMesh()) {
      const retry = () => setMeshTick((n) => n + 1);
      map.once('style.load', retry);
      const timer = window.setTimeout(retry, 300);
      return () => {
        map.off('style.load', retry);
        window.clearTimeout(timer);
      };
    }
    const onZoom = () => {
      try {
        const next = map.getTerrain()?.exaggeration || syncMeshExaggeration(map);
        setMeshEx((prev) => (Math.abs(prev - next) < 0.05 ? prev : next));
      } catch { /* style settling */ }
    };
    map.on('zoom', onZoom);
    return () => { map.off('zoom', onZoom); };
  }, [mapRef, active, exaggeration, meshTick]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !active) return;
    const host = map as Map & { __tplTerrainError?: string };
    const centerReady = () => {
      try {
        const center = map.getCenter();
        const elev = sampleSeatingTerrain(map, center.lng, center.lat);
        return elev != null && Number.isFinite(elev);
      } catch {
        return false;
      }
    };
    const onError = (event: { sourceId?: string; error?: { message?: string } }) => {
      const message = event.error?.message || '';
      if (event.sourceId === TERRAIN_SOURCE_ID || /terrarium|elevation-tiles/i.test(message)) {
        console.warn('[terrain] DEM tile failed:', message || 'DEM tile');
      }
    };
    const onData = (event: { sourceId?: string; dataType?: string }) => {
      if (event.sourceId === TERRAIN_SOURCE_ID && (event.dataType === 'source' || event.dataType === 'content')) {
        if (centerReady() || !host.__tplTerrainError) setTerrainStatus(centerReady() ? 'on' : 'loading');
      }
    };
    const mark = () => {
      if (centerReady()) {
        host.__tplTerrainError = '';
        setTerrainStatus('on');
      } else if (host.__tplTerrainError) setTerrainStatus('failed');
      else if (map.getSource(TERRAIN_SOURCE_ID) && map.getTerrain()) setTerrainStatus('loading');
    };
    map.on('error', onError);
    map.on('data', onData);
    map.on('idle', mark);
    mark();
    return () => {
      map.off('error', onError);
      map.off('data', onData);
      map.off('idle', mark);
    };
  }, [mapRef, active, meshTick]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !active) return;
    const drawing = tool !== 'none';
    setTerrainDrawing(map, drawing);
    if (drawing) map.doubleClickZoom.disable();
    else map.doubleClickZoom.enable();
    map.getCanvas().style.cursor = drawing ? 'crosshair' : '';
    const onClick = (event: { lngLat: { lng: number; lat: number } }) => {
      if (tool === 'none') return;
      const next: [number, number] = [event.lngLat.lng, event.lngLat.lat];
      setPoints((prev) => [...prev, next]);
      setArea(null);
    };
    map.on('click', onClick);
    return () => {
      setTerrainDrawing(map, false);
      map.doubleClickZoom.enable();
      map.off('click', onClick);
    };
  }, [mapRef, active, tool]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !active) return;
    let frame = 0;
    const onMove = (event: { lngLat: { lng: number; lat: number } }) => {
      cursor.current = [event.lngLat.lng, event.lngLat.lat];
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        const [lng, lat] = cursor.current ?? [event.lngLat.lng, event.lngLat.lat];
        const z = trueZ(map, lng, lat);
        const slope = slopeAt(map, lng, lat);
        if (z == null) {
          const text = `${fmtDeg(lng, lat)}\nElevation loading`;
          if (text !== readoutRef.current) {
            readoutRef.current = text;
            setReadout(text);
          }
          void elevationMeters(lng, lat, map.getZoom()).then((meters) => {
            if (meters == null || !Number.isFinite(meters) || Math.abs(meters) < 1) return;
            const grade = slope ? `${slope.slope.toFixed(1)}% · ${slopeBand(slope.slope)}` : 'slope loading';
            const next = `${fmtDeg(lng, lat)}\n${fmtM(meters)}\nSlope ${grade}`;
            readoutRef.current = next;
            setReadout(next);
          }).catch(() => { /* the mesh sample retries on the next move */ });
          return;
        }
        const grade = slope ? `${slope.slope.toFixed(1)}% · ${slopeBand(slope.slope)}` : 'slope loading';
        const text = `${fmtDeg(lng, lat)}\n${fmtM(z)}\nSlope ${grade}`;
        if (text === readoutRef.current) return;
        readoutRef.current = text;
        setReadout(text);
      });
    };
    map.on('mousemove', onMove);
    map.on('click', onMove);
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      map.off('mousemove', onMove);
      map.off('click', onMove);
    };
  }, [mapRef, active, exaggeration]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !active) return;
    let timer = 0;
    let paintedKey = '';
    let job = 0;
    const paint = () => {
      try {
        const zoom = map.getZoom();
        setViewZoom((prev) => ((prev < 9) === (zoom < 9) ? prev : zoom));
        const center = map.getCenter();
        const cell = terrariumCellMeters(Math.min(15, zoom), center.lat);
        setNote(`DEM pixel about ${Math.round(cell).toLocaleString('en-US')} m at this view. Terrarium tiles stop at zoom 15, and the source data is often 10–30 m. Numbers are true elevation. The mesh uses the relief slider at every zoom, and it starts at true scale.`);
        const key = `${zoom.toFixed(2)}:${center.lng.toFixed(3)}:${center.lat.toFixed(3)}:${map.getBearing().toFixed(0)}:${map.getPitch().toFixed(0)}:${contours}:${shade}:${intervalFt}`;
        if (key === paintedKey) return;
        const grid = (contours || shade !== 'off') && zoom >= 9 ? buildGrid(map) : null;
        if ((contours || shade !== 'off') && zoom < 9) {
          setContourCount(null);
          clearOverlay(map, CONTOUR_SRC);
          clearOverlay(map, SHADE_SRC);
        }
        if (!grid) {
          if (!contours) clearOverlay(map, CONTOUR_SRC);
          if (shade === 'off') clearOverlay(map, SHADE_SRC);
          if (zoom < 9 || (!contours && shade === 'off')) paintedKey = key;
          return;
        }
        const token = ++job;
        const draw = (contoursGeo: FeatureCollection, pixels: Uint8ClampedArray | null) => {
          if (token !== job) return;
          if (contours) upsertGeo(map, CONTOUR_SRC, contoursGeo, beforeGrid(map), 'line');
          else clearOverlay(map, CONTOUR_SRC);
          setContourCount((prev) => {
            const next = contours ? contoursGeo.features.length : null;
            return prev === next ? prev : next;
          });
          if (shade !== 'off' && pixels) paintShade(map, grid, pixels);
          else clearOverlay(map, SHADE_SRC);
          emphasizeAnalysis(map, tab === 'analysis');
          paintedKey = key;
        };
        analyzeTerrain({
          values: grid.values,
          origin: grid.origin,
          cellM: grid.cellM,
          intervalFt,
          shade,
          pitch: grid.pitch,
        }).then((result) => draw(result.contours, result.pixels)).catch(() => {
          draw(
            contourGeoJSON(grid.values, grid.origin, grid.cellM, intervalFt),
            shade === 'off' ? null : shadePixels(grid.values, grid.cellM, grid.pitch, shade),
          );
        });
      } catch (err) {
        console.warn('[terrain] overlay', err);
      }
    };
    const schedule = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(paint, 400);
    };
    paint();
    const retry = window.setTimeout(paint, 1400);
    map.on('moveend', schedule);
    return () => {
      window.clearTimeout(timer);
      window.clearTimeout(retry);
      map.off('moveend', schedule);
      clearOverlay(map, CONTOUR_SRC);
      clearOverlay(map, SHADE_SRC);
    };
  }, [mapRef, active, contours, shade, intervalFt, exaggeration, tab]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !active) return;
    try {
      upsertGeo(map, DRAW_SRC, drawCollection(points, tool), undefined, 'draw');
    } catch (err) {
      console.warn('[terrain] draw', err);
    }
    return () => clearOverlay(map, DRAW_SRC);
  }, [mapRef, active, points, tool]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !active || tool !== 'profile' || points.length < 2) return;
    let tries = 0;
    const run = () => {
      const step = Math.max(30, terrariumCellMeters(map.getZoom(), points[0][1]));
      const path = resampleLine(points, step).slice(0, 500);
      const elevations = path.map(([lng, lat]) => trueZ(map, lng, lat) ?? Number.NaN);
      const next = profileFromElevations(path, elevations);
      setProfile(next);
      tries += 1;
      const max = next.reduce((m, sample) => Math.max(m, sample.elevationM), 0);
      if (max > 1 || tries > 8) map.off('idle', run);
    };
    run();
    map.on('idle', run);
    const again = window.setTimeout(run, 900);
    return () => {
      window.clearTimeout(again);
      map.off('idle', run);
    };
  }, [mapRef, active, tool, points, exaggeration]);

  const pivot = (): [number, number] | null => selectedLngLat ?? cursor.current;

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !active || !areaRing || areaRing.length < 4) return;
    let tries = 0;
    const run = () => {
      const stats = measureArea(map, areaRing);
      setArea(stats);
      tries += 1;
      if (stats.maxM > 1 || stats.cellCount === 0 || tries > 8) map.off('idle', run);
    };
    run();
    map.on('idle', run);
    const again = window.setTimeout(run, 900);
    return () => {
      window.clearTimeout(again);
      map.off('idle', run);
    };
  }, [mapRef, active, areaRing, exaggeration]);

  const finishArea = () => {
    if (points.length < 3) return;
    setAreaRing(points[0] === points[points.length - 1] ? points : [...points, points[0]]);
  };

  const useSelectedLine = () => {
    const map = mapRef.current;
    if (!map || selectedLineId == null) return;
    const coords = lineCoordinates(map, selectedLineId);
    if (!coords || coords.length < 2) {
      setNote('That line is not in the loaded tiles. Zoom to it, then profile it again.');
      return;
    }
    setTool('profile');
    setPoints(coords);
    setArea(null);
    setAreaRing(null);
  };

  if (!active) return null;
  const stats = profile && profile.length > 1 ? profileStats(profile) : null;
  const sunNow = mapRef.current ? cameraSun(mapRef.current) : null;
  const hourShown = light.preset === 'hour' ? light.hour : (sunNow?.hour ?? light.hour);
  const imagery = basemap ?? localBasemap;
  const chooseImagery = (mode: BasemapMode) => {
    setLocalBasemap(mode);
    if (onBasemap) onBasemap(mode);
    else if (mapRef.current) syncImagery(mapRef.current, mode === 'satellite');
  };
  const cls = [
    'tpl-dock',
    'tpl-terrain-studio',
    besidePanel ? 'is-panel-right' : '',
    collapsed ? 'is-collapsed' : '',
    compact ? 'is-compact' : '',
  ].filter(Boolean).join(' ');
  const tabs: { id: DockTab; label: string; Icon: typeof Sun }[] = [
    { id: 'terrain', label: 'Terrain', Icon: Mountain },
    { id: 'analysis', label: 'Analysis', Icon: Ruler },
    { id: 'lighting', label: 'Lighting', Icon: Sun },
    { id: 'layers', label: 'Layers', Icon: Layers },
  ];

  return (
    <aside className={cls} aria-label="Map tools">
      <div className="tpl-dock-bar" role="tablist" aria-label="Map tools">
        {tabs.map(({ id, label, Icon }) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id && !collapsed}
            title={label}
            onClick={() => {
              if (collapsed || tab !== id) {
                setCollapsed(false);
                remember('tpl.dock.collapsed', false);
                setTab(id);
                if (id === 'analysis') setTool((current) => (current === 'none' ? 'profile' : current));
              }
            }}
          >
            <Icon size={15} strokeWidth={1.75} />
            <span>{label}</span>
          </button>
        ))}
        <button
          type="button"
          className="tpl-dock-density"
          title={compact ? 'Roomy' : 'Compact'}
          aria-pressed={compact}
          onClick={() => { const next = !compact; setCompact(next); remember('tpl.dock.compact', next); }}
        >
          <Type size={15} strokeWidth={1.75} />
          <span>Text</span>
        </button>
        <button
          type="button"
          title={collapsed ? 'Expand' : 'Collapse'}
          aria-expanded={!collapsed}
          onClick={() => { const next = !collapsed; setCollapsed(next); remember('tpl.dock.collapsed', next); }}
        >
          {collapsed ? <PanelRightOpen size={15} /> : <PanelRightClose size={15} />}
        </button>
      </div>
      {!collapsed && (
        <div className="tpl-dock-body" role="tabpanel">
          {tab === 'terrain' && (
            <>
              <p className={'tpl-terrain-status' + (terrainStatus === 'failed' ? ' is-failed' : terrainStatus === 'loading' ? ' is-loading' : '')}>
                {terrainStatus === 'failed'
                  ? 'Terrain: failed — DEM tiles did not load'
                  : terrainStatus === 'loading'
                    ? 'Terrain: loading'
                    : `Terrain: on · ${meshEx.toFixed(1)}×`}
              </p>
              {terrainStatus === 'loading' ? (
                <div className="tpl-skel" aria-hidden="true"><span /><span /><span /></div>
              ) : (
                <pre className="tpl-terrain-live">{readout || 'Move over the terrain'}</pre>
              )}
              <p className="tpl-terrain-hint">{touch
                ? 'One finger pans. Pinch zooms. Two fingers drag to orbit.'
                : 'Left-drag pans. Right-drag, Ctrl-drag, or middle-drag orbits the point under the pointer. Scroll zooms toward the cursor.'}</p>
              <div className="tpl-terrain-nav" role="group" aria-label="Orbit, tilt, and zoom">
                <button type="button" onClick={() => mapRef.current && orbitBy(mapRef.current, -18, 0, pivot())}>Orbit left</button>
                <button type="button" onClick={() => mapRef.current && orbitBy(mapRef.current, 18, 0, pivot())}>Orbit right</button>
                <button type="button" onClick={() => mapRef.current && orbitBy(mapRef.current, 0, 8, pivot())}>Tilt up</button>
                <button type="button" onClick={() => mapRef.current && orbitBy(mapRef.current, 0, -8, pivot())}>Tilt down</button>
                <button type="button" onClick={() => mapRef.current && zoomBy(mapRef.current, 0.6, pivot())}>Zoom in</button>
                <button type="button" onClick={() => mapRef.current && zoomBy(mapRef.current, -0.6, pivot())}>Zoom out</button>
                <button type="button" onClick={() => mapRef.current && resetOrbit(mapRef.current, pivot())}>Reset</button>
              </div>
              <label className="tpl-terrain-slider">
                <span>Relief {exaggeration.toFixed(1)}×</span>
                <input
                  type="range"
                  min={MIN_EXAGGERATION}
                  max={MAX_EXAGGERATION}
                  step={0.1}
                  value={exaggeration}
                  onChange={(event) => {
                    const next = clampReliefSlider(Number(event.target.value));
                    const map = mapRef.current;
                    if (map) setCloseInExaggeration(map, next, true);
                    setExaggeration(next);
                  }}
                />
              </label>
            </>
          )}
          {tab === 'analysis' && (
            <>
              <p className="tpl-terrain-toolhead">Pick a tool, then click the map</p>
              {viewZoom < 9 && <p className="tpl-terrain-hint">Zoom in to 9+ for contours and slope</p>}
              {viewZoom >= 9 && contours && contourCount === 0 && (
                <p className="tpl-terrain-hint">
                  {intervalFt <= 10
                    ? `No contours at ${intervalFt} ft here`
                    : `No contours at ${intervalFt} ft here — try 10 ft`}
                </p>
              )}
              <div className="tpl-terrain-row">
                <label><input type="checkbox" checked={contours} onChange={(e) => writeContours(e.target.checked)} /> Contours</label>
                <select value={intervalFt} onChange={(e) => setIntervalFt(Number(e.target.value))} aria-label="Contour interval">
                  {INTERVALS.map((ft) => <option key={ft} value={ft}>{ft} ft</option>)}
                </select>
              </div>
              <div className="tpl-terrain-row" role="group" aria-label="Slope shading">
                {(['off', 'slope', 'aspect'] as Shade[]).map((id) => (
                  <button key={id} type="button" aria-pressed={shade === id} onClick={() => setShade(id)}>
                    {id === 'off' ? 'No shade' : id === 'slope' ? 'Slope' : 'Aspect'}
                  </button>
                ))}
              </div>
              {shade === 'slope' && (
                <ul className="tpl-slope-legend">
                  {SLOPE_RGBA.map((stop, i) => (
                    <li key={stop.max}>
                      <i style={{ background: `rgba(${stop.color.slice(0, 3).join(',')},${stop.color[3] / 255})` }} />
                      {['0–2%', '2–5%', '5–10%', '10–15%', 'Over 15%'][i]}
                    </li>
                  ))}
                </ul>
              )}
              <div className="tpl-terrain-row">
                <button type="button" aria-pressed={tool === 'profile'} onClick={() => { setTool(tool === 'profile' ? 'none' : 'profile'); setPoints([]); }}>Profile</button>
                <button type="button" aria-pressed={tool === 'area'} onClick={() => { setTool(tool === 'area' ? 'none' : 'area'); setPoints([]); }}>Area</button>
                <button type="button" onClick={() => { setPoints([]); setProfile(null); setArea(null); setAreaRing(null); }}>Clear</button>
              </div>
              {tool === 'profile' && <p className="tpl-terrain-hint">Click two or more points. The chart uses the ground between them.</p>}
              {tool === 'area' && (
                <div className="tpl-terrain-row">
                  <p className="tpl-terrain-hint">Click a polygon. These maps have no parcel layer, so the outline is the area.</p>
                  <button type="button" onClick={finishArea} disabled={points.length < 3}>Close shape</button>
                </div>
              )}
              <button type="button" className="tpl-terrain-line" onClick={useSelectedLine} disabled={selectedLineId == null}>
                Profile selected line
              </button>
              {stats && (
                <div className="tpl-terrain-stats">
                  <ProfileChart samples={profile ?? []} />
                  <p>Distance {(stats.distanceM / 1000).toFixed(2)} km</p>
                  <p>Min {fmtM(stats.minM)}</p>
                  <p>Max {fmtM(stats.maxM)}</p>
                  <p>Gain {fmtM(stats.gainM)} · loss {fmtM(stats.lossM)}</p>
                  <p>Max grade {stats.maxGradePct.toFixed(1)}%</p>
                </div>
              )}
              {area && area.cellCount > 0 && (
                <div className="tpl-terrain-stats">
                  <p>Samples {area.cellCount} · cell {Math.round(Math.sqrt(area.cellAreaM2))} m</p>
                  <p>Min {fmtM(area.minM)}</p>
                  <p>Max {fmtM(area.maxM)} · relief {fmtM(area.reliefM)}</p>
                  <p>Mean {fmtM(area.meanM)}</p>
                  <p>Mean slope {area.meanSlopePct.toFixed(1)}% · max {area.maxSlopePct.toFixed(1)}%</p>
                  <p>Under 5% slope {area.pctUnder5.toFixed(0)}% of samples</p>
                  <p>Cut {Math.round(area.cutM3).toLocaleString('en-US')} m³ · fill {Math.round(area.fillM3).toLocaleString('en-US')} m³</p>
                  <p className="tpl-terrain-hint">Rule-of-thumb pad at the mean elevation. Not a survey or a grading plan.</p>
                </div>
              )}
              {routePanel ?? <p className="tpl-terrain-hint">Pin a line or substation to trace the plants it can reach.</p>}
              <p className="tpl-terrain-hint">{note}</p>
            </>
          )}
          {tab === 'lighting' && (
            <>
              <p className="tpl-lamp-status" role="status" aria-live="polite">Lamps: {lampStatusText(lamps)}</p>
              <div className="tpl-terrain-row" role="group" aria-label="Time of day">
                {(['day', 'dusk', 'night'] as const).map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    aria-pressed={light.preset === preset}
                    disabled={preset !== 'night' && !daylightOpen()}
                    onClick={() => setLighting({ preset })}
                  >
                    {preset[0].toUpperCase() + preset.slice(1)}
                  </button>
                ))}
                <button type="button" aria-pressed={light.preset === 'now'} disabled={!daylightOpen()} onClick={() => setLighting({ preset: 'now' })}>Now</button>
              </div>
              <label className="tpl-terrain-slider">
                <span>Hour {hourShown.toFixed(1)} · sun {sunNow ? `${Math.round(sunNow.pose.altitudeDeg)}°` : '—'}</span>
                <input
                  type="range"
                  min={0}
                  max={24}
                  step={0.25}
                  value={Math.max(0, Math.min(24, hourShown))}
                  aria-label="Time of day"
                  disabled={!daylightOpen()}
                  onChange={(event) => setLighting({ preset: 'hour', hour: Number(event.target.value) })}
                />
              </label>
              <label className="tpl-terrain-row">
                <input type="checkbox" checked={light.cityLights} onChange={(e) => setLighting({ cityLights: e.target.checked })} />
                City lights
              </label>
              <label className="tpl-terrain-row">
                <input type="checkbox" checked={light.shadows} onChange={(e) => setLighting({ shadows: e.target.checked })} />
                Shadows
              </label>
              <p className="tpl-terrain-hint">The map opens at night. Day, dusk, and the hour slider turn on only when the ground in view is more than 150 square miles, and zooming back in returns to night. Towns read from the city-light drape and warm asphalt. Street-lamp dots are not drawn. From zoom 14 the streets are real-width asphalt, sidewalks join at zoom 16, and buildings are plain masses seated on the terrain.</p>
            </>
          )}
          {tab === 'layers' && (
            <>
              <label className="tpl-terrain-row">
                <input type="checkbox" checked={xray} onChange={(e) => setXray(e.target.checked)} />
                {XRAY_MODE_LABEL}
              </label>
              {xray && (
                <p className="tpl-terrain-hint">
                  {XRAY_LEGEND.map((item) => item.label).join(' · ')}. {XRAY_DISCLAIMER}
                </p>
              )}
              <label className="tpl-terrain-row">
                <input type="checkbox" checked={imagery === 'satellite'} onChange={(e) => chooseImagery(e.target.checked ? 'satellite' : 'map')} />
                USGS imagery
              </label>
              <label className="tpl-terrain-row">
                <input type="checkbox" checked={buildingsOn} onChange={(e) => setBuildingsOn(e.target.checked)} />
                Buildings
              </label>
              {onAnalysisColumns && (
                <label className="tpl-terrain-row">
                  <input type="checkbox" checked={analysisColumns} onChange={(e) => onAnalysisColumns(e.target.checked)} />
                  Analysis columns
                </label>
              )}
              <p className="tpl-terrain-hint">USGS Imagery is public-domain aerial photography for the United States, draped on the terrain. It is the close-zoom satellite. No other imagery provider is used.</p>
            </>
          )}
        </div>
      )}
    </aside>
  );
}

function drawCollection(points: [number, number][], tool: Tool): FeatureCollection {
  const features: FeatureCollection['features'] = [];
  if (points.length >= 2) {
    const ring = tool === 'area' && points.length >= 3 ? [...points, points[0]] : points;
    features.push({
      type: 'Feature',
      properties: {},
      geometry: { type: 'LineString', coordinates: ring },
    });
  }
  if (tool === 'area' && points.length >= 3) {
    features.push({
      type: 'Feature',
      properties: { fill: true },
      geometry: { type: 'Polygon', coordinates: [[...points, points[0]]] },
    });
  }
  for (const p of points) {
    features.push({ type: 'Feature', properties: { pt: true }, geometry: { type: 'Point', coordinates: p } });
  }
  return { type: 'FeatureCollection', features };
}

function upsertGeo(map: Map, id: string, data: FeatureCollection, before: string | undefined, kind: 'line' | 'draw'): void {
  const existing = map.getSource(id) as GeoJSONSource | undefined;
  if (existing) {
    existing.setData(data);
    return;
  }
  map.addSource(id, { type: 'geojson', data });
  if (kind === 'line') {
    map.addLayer({
      id: `${id}-line`,
      type: 'line',
      source: id,
      paint: { 'line-color': '#d5deea', 'line-width': 1.1, 'line-opacity': 0.85 },
    }, before);
    map.addLayer({
      id: `${id}-label`,
      type: 'symbol',
      source: id,
      layout: {
        'symbol-placement': 'line',
        'text-field': ['concat', ['to-string', ['get', 'ft']], ' ft'],
        'text-size': 11,
        'text-font': ['Noto Sans Regular'],
        'symbol-spacing': 280,
      },
      paint: { 'text-color': '#f4f7fb', 'text-halo-color': '#070b12', 'text-halo-width': 1.2 },
    }, before);
    return;
  }
  map.addLayer({
    id: `${id}-fill`,
    type: 'fill',
    source: id,
    filter: ['==', ['geometry-type'], 'Polygon'],
    paint: { 'fill-color': '#3de8d0', 'fill-opacity': 0.16 },
  });
  map.addLayer({
    id: `${id}-line`,
    type: 'line',
    source: id,
    filter: ['==', ['geometry-type'], 'LineString'],
    paint: { 'line-color': '#f2d48a', 'line-width': 2 },
  });
  map.addLayer({
    id: `${id}-pt`,
    type: 'circle',
    source: id,
    filter: ['==', ['geometry-type'], 'Point'],
    paint: { 'circle-radius': 4, 'circle-color': '#f2d48a', 'circle-stroke-width': 1, 'circle-stroke-color': '#14120c' },
  });
}

/** The Analysis tab is open: contours and slope have to read on the dark basemap. */
function emphasizeAnalysis(map: Map, on: boolean): void {
  if (map.getLayer('tpl-contour-line')) {
    map.setPaintProperty('tpl-contour-line', 'line-width', on ? 2.6 : 1.1);
    map.setPaintProperty('tpl-contour-line', 'line-opacity', on ? 1 : 0.85);
    map.setPaintProperty('tpl-contour-line', 'line-color', on ? '#f7fbff' : '#d5deea');
  }
  if (map.getLayer('tpl-contour-label')) {
    map.setPaintProperty('tpl-contour-label', 'text-halo-width', on ? 1.8 : 1.2);
    map.setLayoutProperty('tpl-contour-label', 'text-size', on ? 12 : 11);
  }
  if (map.getLayer('tpl-shade-raster')) {
    map.setPaintProperty('tpl-shade-raster', 'raster-opacity', on ? 0.86 : 0.48);
  }
}

function paintShade(map: Map, grid: Grid, pixels: Uint8ClampedArray): void {
  const rows = grid.values.length;
  const cols = grid.values[0]?.length ?? 0;
  if (rows < 2 || cols < 2 || pixels.length < rows * cols * 4) return;
  const canvas = document.createElement('canvas');
  canvas.width = cols;
  canvas.height = rows;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const image = new ImageData(new Uint8ClampedArray(pixels), cols, rows);
  ctx.putImageData(image, 0, 0);
  const east = offsetMeters(grid.origin[0], grid.origin[1], (cols - 1) * grid.cellM, 0);
  const south = offsetMeters(grid.origin[0], grid.origin[1], 0, -((rows - 1) * grid.cellM));
  const se = offsetMeters(grid.origin[0], grid.origin[1], (cols - 1) * grid.cellM, -((rows - 1) * grid.cellM));
  const coordinates: [[number, number], [number, number], [number, number], [number, number]] = [
    grid.origin, east, se, south,
  ];
  const url = canvas.toDataURL();
  const source = map.getSource(SHADE_SRC) as { updateImage?: (o: { url: string; coordinates: typeof coordinates }) => void } | undefined;
  if (source?.updateImage) {
    source.updateImage({ url, coordinates });
    return;
  }
  if (map.getSource(SHADE_SRC)) return;
  map.addSource(SHADE_SRC, { type: 'image', url, coordinates });
  map.addLayer({
    id: `${SHADE_SRC}-raster`,
    type: 'raster',
    source: SHADE_SRC,
    paint: { 'raster-opacity': 0.48, 'raster-fade-duration': 0 },
  }, beforeGrid(map));
}

function clearOverlay(map: Map, id: string): void {
  for (const layer of [`${id}-label`, `${id}-line`, `${id}-fill`, `${id}-pt`, `${id}-raster`]) {
    if (map.getLayer(layer)) map.removeLayer(layer);
  }
  if (map.getSource(id)) map.removeSource(id);
}
