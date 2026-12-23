import type { Map } from 'maplibre-gl';
import { seatGroundStack } from '../terrain/groundStyle';
import { wetlandOverlayUrl } from './sources';

const SOURCE = 'tpl-nwi';
const LAYER = 'tpl-nwi';

type Host = Map & { __tplNwiTimer?: number; __tplNwiKey?: string; __tplNwiDirty?: boolean };

/** NWI polygons for the current close view. A wide view does not request them. */
export function scheduleWetlandOverlay(map: Map): void {
  const host = map as Host;
  // A burst of moveend events used to keep postponing the request until it never ran.
  // Later events mark the view dirty so the viewport at the end of the window is fetched.
  if (host.__tplNwiTimer) {
    host.__tplNwiDirty = true;
    return;
  }
  host.__tplNwiTimer = window.setTimeout(() => {
    host.__tplNwiTimer = 0;
    host.__tplNwiDirty = false;
    void loadWetlands(map).finally(() => {
      if (host.__tplNwiDirty) scheduleWetlandOverlay(map);
    });
  }, 400);
}

function viewBox(map: Map): { west: number; south: number; east: number; north: number } {
  const center = map.getCenter();
  const latSpan = Math.min(0.06, 0.09 / 2 ** Math.max(0, map.getZoom() - 13));
  const lngSpan = latSpan / Math.max(0.2, Math.cos((center.lat * Math.PI) / 180));
  return {
    west: center.lng - lngSpan,
    south: center.lat - latSpan,
    east: center.lng + lngSpan,
    north: center.lat + latSpan,
  };
}

type StoredWetland = {
  properties: Record<string, unknown>;
  geometry?: { type?: string; coordinates?: unknown };
};

const wetlandFeatures = new WeakMap<object, StoredWetland[]>();

function note(map: Map, message: string): void {
  (map as Map & { __tplNwiDebug?: string }).__tplNwiDebug = message;
}

function ringContains(ring: number[][], lng: number, lat: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i]?.[0];
    const yi = ring[i]?.[1];
    const xj = ring[j]?.[0];
    const yj = ring[j]?.[1];
    if (xi == null || yi == null || xj == null || yj == null) continue;
    if ((yi > lat) !== (yj > lat) && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** The wetland polygon under a click. Terrain draping can hide the fill from a screen query. */
export function wetlandAt(map: object, lng: number, lat: number): Record<string, unknown> | null {
  for (const feature of wetlandFeatures.get(map) ?? []) {
    const geometry = feature.geometry;
    const coordinates = geometry?.coordinates;
    if (!geometry || !Array.isArray(coordinates)) continue;
    if (geometry.type === 'Polygon' && ringContains(coordinates[0] as number[][], lng, lat)) return feature.properties;
    if (geometry.type === 'MultiPolygon' && (coordinates as number[][][][]).some((polygon) => ringContains(polygon[0], lng, lat))) {
      return feature.properties;
    }
  }
  return null;
}

async function fetchWetlands(map: Map, box: { west: number; south: number; east: number; north: number }): Promise<unknown> {
  const local = `/api/ecology?kind=nwi-overlay&west=${box.west}&south=${box.south}&east=${box.east}&north=${box.north}`;
  try {
    const res = await fetch(local);
    if (res.ok) return await res.json();
    note(map, `proxy ${res.status}`);
  } catch (err) {
    note(map, `proxy ${err instanceof Error ? err.message : 'failed'}`);
  }
  try {
    const res = await fetch(wetlandOverlayUrl(box.west, box.south, box.east, box.north));
    if (!res.ok) {
      note(map, `public ${res.status}`);
      return null;
    }
    return await res.json();
  } catch (err) {
    note(map, `public ${err instanceof Error ? err.message : 'failed'}`);
    return null;
  }
}

async function loadWetlands(map: Map): Promise<void> {
  const host = map as Host;
  if (map.getZoom() < 13.2) {
    note(map, `zoom ${map.getZoom().toFixed(1)}`);
    if (map.getLayer(LAYER)) map.setLayoutProperty(LAYER, 'visibility', 'none');
    return;
  }
  const box = viewBox(map);
  const { west, south, east, north } = box;
  const key = `${west.toFixed(3)}|${south.toFixed(3)}|${east.toFixed(3)}|${north.toFixed(3)}`;
  if (key === host.__tplNwiKey && map.getSource(SOURCE)) {
    if (map.getLayer(LAYER)) map.setLayoutProperty(LAYER, 'visibility', 'visible');
    return;
  }
  let payload: unknown;
  try {
    payload = await fetchWetlands(map, box);
  } catch (err) {
    note(map, err instanceof Error ? err.message : 'fetch failed');
    return;
  }
  const count = payload && typeof payload === 'object' && Array.isArray((payload as { features?: unknown[] }).features)
    ? (payload as { features: unknown[] }).features.length
    : -1;
  if (count < 0) {
    note(map, 'no features');
    return;
  }
  note(map, `features ${count}`);
  const data = JSON.parse(JSON.stringify(payload)) as { type?: string; features?: StoredWetland[] };
  wetlandFeatures.set(map, Array.isArray(data.features) ? data.features : []);
  host.__tplNwiKey = key;
  const existing = map.getSource(SOURCE) as { setData?: (next: unknown) => void } | undefined;
  if (existing?.setData) existing.setData(data);
  else {
    try {
      map.addSource(SOURCE, { type: 'geojson', data: data as never });
    } catch (err) {
      note(map, `add ${err instanceof Error ? err.message : 'failed'}`);
      return;
    }
  }
  if (!map.getLayer(LAYER)) {
    const before = map.getLayer('waterway') ? 'waterway' : map.getLayer('water') ? 'water' : undefined;
    try {
      map.addLayer({
        id: LAYER,
        type: 'fill',
        source: SOURCE,
        paint: {
          'fill-color': '#1a4d48',
          'fill-opacity': 0.55,
          'fill-outline-color': '#3d8a80',
        },
      }, before);
    } catch {
      return;
    }
  } else {
    map.setLayoutProperty(LAYER, 'visibility', 'visible');
  }
  try { seatGroundStack(map); } catch { /* ground stack is optional */ }
}
