export type LngLat = [number, number];

const METERS_PER_DEG_LAT = 110540;

export function metersPerDegLng(lat: number): number {
  return 111320 * Math.cos((lat * Math.PI) / 180);
}

export function haversineM(a: LngLat, b: LngLat): number {
  const lat = ((a[1] + b[1]) / 2) * Math.PI / 180;
  const dx = (b[0] - a[0]) * (111320 * Math.cos(lat));
  const dy = (b[1] - a[1]) * METERS_PER_DEG_LAT;
  return Math.hypot(dx, dy);
}

/** Clockwise degrees from north. East is 90. Deck yaw 0 points model +X east, so a crossarm along +X uses `-bearingDeg`. */
export function bearingDeg(a: LngLat, b: LngLat): number {
  const lat = ((a[1] + b[1]) / 2) * Math.PI / 180;
  const east = (b[0] - a[0]) * (111320 * Math.cos(lat));
  const north = (b[1] - a[1]) * METERS_PER_DEG_LAT;
  return (Math.atan2(east, north) * 180) / Math.PI;
}

export function offsetMeters(lng: number, lat: number, eastM: number, northM: number): LngLat {
  return [lng + eastM / metersPerDegLng(lat), lat + northM / METERS_PER_DEG_LAT];
}

/** Shift a polyline sideways. Positive lateralM is to the left of the travel direction. */
export function offsetPolyline(coords: LngLat[], lateralM: number): LngLat[] {
  if (lateralM === 0) return coords.map((c) => [c[0], c[1]]);
  const out: LngLat[] = [];
  for (let i = 0; i < coords.length; i++) {
    const a = coords[Math.max(0, i - 1)];
    const b = coords[Math.min(coords.length - 1, i + 1)];
    const east = (b[0] - a[0]) * metersPerDegLng(a[1]);
    const north = (b[1] - a[1]) * METERS_PER_DEG_LAT;
    const len = Math.hypot(east, north) || 1;
    const ox = (-north / len) * lateralM;
    const oy = (east / len) * lateralM;
    out.push(offsetMeters(coords[i][0], coords[i][1], ox, oy));
  }
  return out;
}

export function polylineLengthM(coords: LngLat[]): number {
  let total = 0;
  for (let i = 1; i < coords.length; i++) total += haversineM(coords[i - 1], coords[i]);
  return total;
}

/** Even samples along a polyline, including both ends. */
export function resamplePolyline(coords: LngLat[], spacingM: number, minPts = 8, maxPts = 28): LngLat[] {
  if (coords.length < 2) return coords.map((c) => [c[0], c[1]]);
  const total = polylineLengthM(coords);
  if (!(total > 0)) return [coords[0], coords[coords.length - 1]];
  const n = Math.min(maxPts, Math.max(minPts, Math.round(total / Math.max(8, spacingM)) + 1));
  const out: LngLat[] = [];
  for (let i = 0; i < n; i++) out.push(pointAlong(coords, total * (i / (n - 1))));
  return out;
}

function pointAlong(coords: LngLat[], distM: number): LngLat {
  if (distM <= 0) return [coords[0][0], coords[0][1]];
  let walked = 0;
  for (let i = 1; i < coords.length; i++) {
    const seg = haversineM(coords[i - 1], coords[i]);
    if (walked + seg >= distM && seg > 0) {
      const t = (distM - walked) / seg;
      return [
        coords[i - 1][0] + (coords[i][0] - coords[i - 1][0]) * t,
        coords[i - 1][1] + (coords[i][1] - coords[i - 1][1]) * t,
      ];
    }
    walked += seg;
  }
  const last = coords[coords.length - 1];
  return [last[0], last[1]];
}

export function ringCentroid(ring: LngLat[]): LngLat {
  let twice = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const [x1, y1] = ring[i];
    const [x2, y2] = ring[i + 1];
    const cross = x1 * y2 - x2 * y1;
    twice += cross;
    cx += (x1 + x2) * cross;
    cy += (y1 + y2) * cross;
  }
  if (Math.abs(twice) < 1e-14) {
    let sx = 0;
    let sy = 0;
    const n = Math.max(1, ring.length - 1);
    for (let i = 0; i < n; i++) {
      sx += ring[i][0];
      sy += ring[i][1];
    }
    return [sx / n, sy / n];
  }
  return [cx / (3 * twice), cy / (3 * twice)];
}

export function ringSizeM(ring: LngLat[]): { widthM: number; depthM: number } {
  let minLng = Infinity;
  let maxLng = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;
  for (const [lng, lat] of ring) {
    minLng = Math.min(minLng, lng);
    maxLng = Math.max(maxLng, lng);
    minLat = Math.min(minLat, lat);
    maxLat = Math.max(maxLat, lat);
  }
  const mid = (minLat + maxLat) / 2;
  return {
    widthM: (maxLng - minLng) * metersPerDegLng(mid),
    depthM: (maxLat - minLat) * METERS_PER_DEG_LAT,
  };
}

export type BBox = { west: number; south: number; east: number; north: number };

export function bboxContains(outer: BBox, inner: BBox): boolean {
  return outer.west <= inner.west && outer.south <= inner.south && outer.east >= inner.east && outer.north >= inner.north;
}

export function expandBBox(b: BBox, fraction: number): BBox {
  const dx = (b.east - b.west) * fraction;
  const dy = (b.north - b.south) * fraction;
  return { west: b.west - dx, south: b.south - dy, east: b.east + dx, north: b.north + dy };
}

/** Snap outward so a small pan reuses the cached request. */
/**
 * Ground bbox for a zoom, ignoring the horizon stretch of a pitched camera.
 * A tilted getBounds() can reach tens of kilometres past the detail the user
 * is looking at, which would blow up the Overpass request.
 */
export function groundBBox(lng: number, lat: number, zoom: number, widthPx: number, heightPx: number, pitchDeg = 0): BBox {
  const mpp = (156543.03392 * Math.cos((lat * Math.PI) / 180)) / 2 ** Math.max(0, zoom);
  const halfW = ((widthPx || 800) * mpp) / 2;
  const halfH = ((heightPx || 600) * mpp) / 2;
  // A pitched camera sees far past the nadir box. Towers on that ground have to
  // load with the span, or the conductor draws on with no structures under it.
  const pitch = Math.min(78, Math.max(0, pitchDeg));
  const stretch = pitch < 18 ? 1 : Math.min(3.4, 1 / Math.max(0.3, Math.cos((pitch * Math.PI) / 180)));
  const dLng = (halfW * stretch) / metersPerDegLng(lat);
  const dLat = (halfH * stretch) / METERS_PER_DEG_LAT;
  return {
    west: lng - dLng * 1.15,
    east: lng + dLng * 1.15,
    south: lat - dLat * (pitch < 18 ? 0.65 : 1.15),
    north: lat + dLat * (pitch < 18 ? 1.45 : 1.55),
  };
}

export function snapBBox(b: BBox, step = 0.02): BBox {
  const floor = (n: number) => Math.floor(n / step) * step;
  const ceil = (n: number) => Math.ceil(n / step) * step;
  return { west: floor(b.west), south: floor(b.south), east: ceil(b.east), north: ceil(b.north) };
}
