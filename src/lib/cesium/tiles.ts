/** Web-mercator tile math shared by roads, marble, and terrain. */

export type TileCoord = { z: number; x: number; y: number };

export function lngLatToTile(lng: number, lat: number, z: number): { x: number; y: number; u: number; v: number } {
  const n = 2 ** z;
  const gx = ((lng + 180) / 360) * n;
  const latR = (lat * Math.PI) / 180;
  const gy = ((1 - Math.log(Math.tan(latR) + 1 / Math.cos(latR)) / Math.PI) / 2) * n;
  const x = Math.min(n - 1, Math.max(0, Math.floor(gx)));
  const y = Math.min(n - 1, Math.max(0, Math.floor(gy)));
  return { x, y, u: gx - x, v: gy - y };
}

export function tileBounds(z: number, x: number, y: number): { west: number; south: number; east: number; north: number } {
  const n = 2 ** z;
  const west = (x / n) * 360 - 180;
  const east = ((x + 1) / n) * 360 - 180;
  const north = tileLat(y, n);
  const south = tileLat(y + 1, n);
  return { west, south, east, north };
}

function tileLat(y: number, n: number): number {
  const merc = Math.PI * (1 - (2 * y) / n);
  return (Math.atan(Math.sinh(merc)) * 180) / Math.PI;
}

/** Tiles covering a lng/lat box, nearest the camera target first. */
export function coveringTiles(
  west: number,
  south: number,
  east: number,
  north: number,
  z: number,
  centerLng: number,
  centerLat: number,
  limit: number,
): TileCoord[] {
  if (z < 0 || east <= west || north <= south) return [];
  const n = 2 ** z;
  const x0 = clamp(Math.floor(((west + 180) / 360) * n), 0, n - 1);
  const x1 = clamp(Math.floor(((Math.min(east, 180) + 180) / 360) * n), 0, n - 1);
  const yNorth = lngLatToTile(centerLng, north, z).y;
  const ySouth = lngLatToTile(centerLng, south, z).y;
  const y0 = Math.min(yNorth, ySouth);
  const y1 = Math.max(yNorth, ySouth);
  const center = lngLatToTile(centerLng, centerLat, z);
  const out: { z: number; x: number; y: number; d: number }[] = [];
  for (let x = x0; x <= x1; x++) {
    for (let y = y0; y <= y1; y++) {
      out.push({ z, x, y, d: (x - center.x) ** 2 + (y - center.y) ** 2 });
    }
  }
  out.sort((a, b) => a.d - b.d);
  return out.slice(0, Math.max(0, limit)).map(({ z: tz, x, y }) => ({ z: tz, x, y }));
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

/** Vector-tile zoom for draped roads. 0 means marble only. */
export function roadTileZoom(zoom: number): number {
  if (zoom < 11) return 0;
  if (zoom >= 15.5) return 15;
  if (zoom >= 14) return 14;
  if (zoom >= 12.4) return 13;
  return 12;
}
