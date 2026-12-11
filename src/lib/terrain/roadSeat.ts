/**
 * Lamp seats on the asphalt edge of the grade-smoothed ribbons.
 * Night lamps stay on the centerline until a road publish fills this grid.
 */
import { groundMeters, type EdgeSeat } from './roadGrade';

const CELL = 0.00025;
let grid = new globalThis.Map<string, EdgeSeat[]>();

export function setRoadEdgeSeats(next: EdgeSeat[]): void {
  grid = new globalThis.Map();
  for (const seat of next) {
    const key = `${Math.floor(seat.lng / CELL)}:${Math.floor(seat.lat / CELL)}`;
    const list = grid.get(key);
    if (list) list.push(seat);
    else grid.set(key, [seat]);
  }
}

/** Nearest edge within `withinM`. A tie prefers the right-hand edge so a centerline lamp does not flicker. */
export function snapRoadEdge(
  lng: number,
  lat: number,
  withinM = 18,
): { lng: number; lat: number; z: number } | null {
  if (!grid.size) return null;
  const cx = Math.floor(lng / CELL);
  const cy = Math.floor(lat / CELL);
  let best: EdgeSeat | null = null;
  let bestD = withinM;
  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      const bucket = grid.get(`${cx + dx}:${cy + dy}`);
      if (!bucket) continue;
      for (const seat of bucket) {
        const d = groundMeters(lng, lat, seat.lng, seat.lat);
        if (d > withinM) continue;
        const closer = d < bestD - 0.75;
        const tied = Math.abs(d - bestD) <= 0.75 && !!best && best.side !== 1 && seat.side === 1;
        if (!best || closer || tied) {
          best = seat;
          bestD = d;
        }
      }
    }
  }
  if (!best) return null;
  return { lng: best.lng, lat: best.lat, z: best.z };
}
