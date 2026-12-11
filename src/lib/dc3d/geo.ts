/** Local-meter helpers for laying cooling units and yards on a footprint. */

export function metersPerDeg(lat: number): { lng: number; lat: number } {
  return {
    lat: 111320,
    lng: 111320 * Math.cos((lat * Math.PI) / 180),
  };
}

export function toLocal(lng: number, lat: number, origin: [number, number]): [number, number] {
  const m = metersPerDeg(origin[1]);
  return [(lng - origin[0]) * m.lng, (lat - origin[1]) * m.lat];
}

export function toLngLat(x: number, y: number, origin: [number, number]): [number, number] {
  const m = metersPerDeg(origin[1]);
  return [origin[0] + x / m.lng, origin[1] + y / m.lat];
}

export function ringCentroid(ring: [number, number][]): [number, number] {
  const pts = ring.length > 1 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1]
    ? ring.slice(0, -1)
    : ring;
  let x = 0;
  let y = 0;
  for (const p of pts) {
    x += p[0];
    y += p[1];
  }
  return [x / pts.length, y / pts.length];
}

export function pointInRing(lng: number, lat: number, ring: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    if ((yi > lat) !== (yj > lat) && lng < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-15) + xi) inside = !inside;
  }
  return inside;
}

/** Bearing of the longest edge, degrees clockwise from north (deck.gl yaw). */
export function longestEdgeYaw(ring: [number, number][]): number {
  let best = 0;
  let bestLen = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const a = ring[i];
    const b = ring[i + 1];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = dx * dx + dy * dy;
    if (len > bestLen) {
      bestLen = len;
      const deg = (Math.atan2(dx, dy) * 180) / Math.PI;
      best = deg;
    }
  }
  return best;
}
