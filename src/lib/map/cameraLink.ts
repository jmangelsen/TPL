/**
 * Shareable camera links for /map and /ground-truth/map.
 *
 * ?cam=lon,lat,zoom,pitch,bearing
 * #map=zoom/lat/lon/bearing/pitch
 */

export type CameraView = {
  lon: number;
  lat: number;
  zoom: number;
  pitch: number;
  bearing: number;
};

function num(value: string | undefined): number | null {
  if (value == null || value.trim() === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function clamp(view: CameraView): CameraView | null {
  if (view.lon < -180 || view.lon > 180 || view.lat < -85 || view.lat > 85) return null;
  if (view.zoom < 0 || view.zoom > 22) return null;
  return {
    lon: view.lon,
    lat: view.lat,
    zoom: view.zoom,
    pitch: Math.min(85, Math.max(0, view.pitch)),
    bearing: ((view.bearing % 360) + 360) % 360,
  };
}

/** Parse a cam query or a #map hash. The query wins when both are present. */
export function parseCameraLocation(href: string): CameraView | null {
  const url = new URL(href, 'http://localhost');
  const cam = url.searchParams.get('cam');
  if (cam) {
    const [lon, lat, zoom, pitch, bearing] = cam.split(',');
    const parsed = [num(lon), num(lat), num(zoom)];
    if (parsed.every((n) => n != null)) {
      return clamp({
        lon: parsed[0] as number,
        lat: parsed[1] as number,
        zoom: parsed[2] as number,
        pitch: num(pitch) ?? 0,
        bearing: num(bearing) ?? 0,
      });
    }
  }
  const hash = url.hash.replace(/^#/, '');
  const body = hash.startsWith('map=') ? hash.slice(4) : '';
  if (!body) return null;
  const [zoom, lat, lon, bearing, pitch] = body.split('/');
  const parsed = [num(zoom), num(lat), num(lon)];
  if (parsed.some((n) => n == null)) return null;
  return clamp({
    lon: parsed[2] as number,
    lat: parsed[1] as number,
    zoom: parsed[0] as number,
    pitch: num(pitch) ?? 0,
    bearing: num(bearing) ?? 0,
  });
}

function trim(n: number, digits: number): string {
  const s = n.toFixed(digits);
  return s.includes('.') ? s.replace(/\.?0+$/, '') : s;
}

/** lon,lat,zoom,pitch,bearing with stable short numbers. */
export function formatCam(view: CameraView): string {
  return [trim(view.lon, 5), trim(view.lat, 5), trim(view.zoom, 2), trim(view.pitch, 1), trim(view.bearing, 1)].join(',');
}

export type MapLaunch = {
  view: CameraView;
  pitched: boolean;
  realistic: boolean;
};

export function launchView(href: string, fallback: CameraView): MapLaunch {
  const url = new URL(href, 'http://localhost');
  const parsed = parseCameraLocation(href);
  const view = parsed ?? fallback;
  const pitched = view.pitch > 1 || url.searchParams.get('d3') === '1';
  const realistic = url.searchParams.get('grid') === 'realistic';
  return { view, pitched, realistic };
}

/** 3D realistic view of a clash, as a path that works on any host. */
export function clashDeepLink(lon: number, lat: number): string {
  const cam = formatCam({ lon, lat, zoom: 16, pitch: 52, bearing: 18 });
  return `/map?cam=${cam}&grid=realistic`;
}

type MapLike = {
  getCenter: () => { lng: number; lat: number };
  getZoom: () => number;
  getPitch: () => number;
  getBearing: () => number;
  on: (type: string, fn: () => void) => void;
  off: (type: string, fn: () => void) => void;
};

/** Write ?cam= as the camera settles. Hash form is read on load, then replaced. */
export function bindCameraUrl(map: MapLike, win: Window = window): () => void {
  let timer = 0;
  const write = () => {
    const center = map.getCenter();
    const next = formatCam({
      lon: center.lng,
      lat: center.lat,
      zoom: map.getZoom(),
      pitch: map.getPitch(),
      bearing: map.getBearing(),
    });
    const url = new URL(win.location.href);
    const hash = url.hash.startsWith('#map=') ? '' : url.hash;
    if (url.searchParams.get('cam') === next && hash === url.hash) return;
    url.searchParams.set('cam', next);
    url.hash = hash;
    const nextHref = `${url.pathname}${url.search}${url.hash}`;
    const here = `${win.location.pathname}${win.location.search}${win.location.hash}`;
    if (nextHref !== here) win.history.replaceState(win.history.state, '', nextHref);
  };
  const onMove = () => {
    win.clearTimeout(timer);
    timer = win.setTimeout(write, 280);
  };
  map.on('moveend', onMove);
  return () => {
    win.clearTimeout(timer);
    map.off('moveend', onMove);
  };
}
