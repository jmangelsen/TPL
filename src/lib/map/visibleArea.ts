/** Visible ground, in square miles. Daylight is allowed only above this. */
export const DAYLIGHT_MIN_SQ_MI = 150;
const SQ_M_PER_SQ_MI = 2_589_988.110336;
const HORIZON_M = 120_000;

export type LngLat = { lng: number; lat: number };

export function daylightAllowed(areaSqMi: number | null | undefined): boolean {
  return typeof areaSqMi === 'number' && Number.isFinite(areaSqMi) && areaSqMi > DAYLIGHT_MIN_SQ_MI;
}

/** Day, dusk, now, and a daytime hour. Night, and a night hour, are not daylight. */
export function presetShowsDaylight(preset: string, hour: number): boolean {
  if (preset === 'night') return false;
  if (preset === 'hour') return hour >= 5 && hour <= 19;
  return preset === 'day' || preset === 'dusk' || preset === 'now';
}

/** Nadir footprint. A pitched camera sees a different area; use the sampled grid for that. */
export function nadirGroundSqMi(lat: number, zoom: number, widthPx: number, heightPx: number): number {
  const mpp = (156543.03392 * Math.cos((lat * Math.PI) / 180)) / 2 ** zoom;
  return (widthPx * mpp * heightPx * mpp) / SQ_M_PER_SQ_MI;
}

function distM(a: LngLat, b: LngLat): number {
  const lat = ((a.lat + b.lat) / 2) * Math.PI / 180;
  const x = (b.lng - a.lng) * 111_320 * Math.cos(lat);
  const y = (b.lat - a.lat) * 110_540;
  return Math.hypot(x, y);
}

export function ringAreaSqMi(center: LngLat, ring: LngLat[]): number | null {
  if (ring.length < 3) return null;
  const lat = (center.lat * Math.PI) / 180;
  const pts = ring.map((point) => ({
    x: (point.lng - center.lng) * 111_320 * Math.cos(lat),
    y: (point.lat - center.lat) * 110_540,
  }));
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    const j = (i + 1) % pts.length;
    sum += pts[i].x * pts[j].y - pts[j].x * pts[i].y;
  }
  const area = Math.abs(sum) / 2;
  if (!Number.isFinite(area) || area <= 0) return null;
  return area / SQ_M_PER_SQ_MI;
}

/**
 * Screen samples, top row first, each row left to right.
 * A sample is dropped once it jumps past the horizon, so a pitched view
 * does not count the sky as ground.
 */
export function visibleGroundFromGrid(center: LngLat, rows: LngLat[][]): number | null {
  const kept: LngLat[][] = [];
  for (const row of rows) {
    const line: LngLat[] = [];
    let prev: LngLat | null = null;
    for (const point of row) {
      if (!Number.isFinite(point.lng) || !Number.isFinite(point.lat)) break;
      const distance = distM(center, point);
      if (distance > HORIZON_M) break;
      if (prev && distance > 40_000 && distance > distM(center, prev) * 4) break;
      line.push(point);
      prev = point;
    }
    if (line.length) kept.push(line);
  }
  if (!kept.length) return null;
  const top = kept[0];
  const bottom = kept[kept.length - 1];
  const ring: LngLat[] = [...top];
  for (let i = 1; i < kept.length - 1; i++) ring.push(kept[i][kept[i].length - 1]);
  if (kept.length > 1) {
    for (let i = bottom.length - 1; i >= 0; i--) ring.push(bottom[i]);
  }
  for (let i = kept.length - 2; i >= 1; i--) ring.push(kept[i][0]);
  return ringAreaSqMi(center, ring);
}

type UnprojectMap = {
  getCanvas: () => { clientWidth: number; clientHeight: number };
  getCenter: () => { lng: number; lat: number };
  unproject: (point: [number, number]) => { lng: number; lat: number };
};

/** Sample the canvas. Pitched horizons are cut off inside visibleGroundFromGrid. */
export function measureVisibleGround(map: UnprojectMap): number | null {
  const canvas = map.getCanvas();
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (width < 32 || height < 32) return null;
  const cols = 6;
  const rowCount = 5;
  const rows: LngLat[][] = [];
  for (let r = 0; r < rowCount; r++) {
    const y = ((r + 0.5) / rowCount) * height;
    const row: LngLat[] = [];
    for (let c = 0; c < cols; c++) {
      const x = ((c + 0.5) / cols) * width;
      const ll = map.unproject([x, y]);
      row.push({ lng: ll.lng, lat: ll.lat });
    }
    rows.push(row);
  }
  const center = map.getCenter();
  return visibleGroundFromGrid({ lng: center.lng, lat: center.lat }, rows);
}
