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

export type LngLatBox = { west: number; south: number; east: number; north: number };

/**
 * Stretch a view box forward along the camera heading. An oblique frustum's
 * picked corners stop short of the horizon, and roads then end on a straight
 * line. `factor` 2.5 pushes the fetch 2.5 view-spans toward the heading.
 */
export function padBoxTowardHeading(box: LngLatBox, lon: number, lat: number, bearingDeg: number, factor = 2.5): LngLatBox {
  const rad = (bearingDeg * Math.PI) / 180;
  const east = Math.sin(rad);
  const north = Math.cos(rad);
  const spanLng = Math.max(1e-5, box.east - box.west);
  const spanLat = Math.max(1e-5, box.north - box.south);
  const along = Math.abs(east) * spanLng + Math.abs(north) * spanLat;
  const tipLng = lon + east * along * factor;
  const tipLat = lat + north * along * factor;
  return {
    west: Math.min(box.west, tipLng),
    east: Math.max(box.east, tipLng),
    south: Math.min(box.south, tipLat),
    north: Math.max(box.north, tipLat),
  };
}

/** A point partway toward the horizon, so a tile cap keeps the forward row. */
export function headingAim(lon: number, lat: number, bearingDeg: number, box: LngLatBox, portion = 0.35): { lon: number; lat: number } {
  const rad = (bearingDeg * Math.PI) / 180;
  return {
    lon: lon + Math.sin(rad) * Math.max(1e-5, box.east - box.west) * portion,
    lat: lat + Math.cos(rad) * Math.max(1e-5, box.north - box.south) * portion,
  };
}

/** Tiles covering a lng/lat box, nearest the aim point first. */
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

/** Building footprints live at zoom 14 even when the road tiles are coarser. */
export const BUILDING_TILE_ZOOM = 14;
/**
 * Nearest tiles inside the same padded view box the roads use. High enough
 * to cover the neighborhoods in an oblique town view, not a downtown disk.
 */
export const BUILDING_TILE_LIMIT = 480;

export function buildingTiles(box: LngLatBox, lng: number, lat: number, limit = BUILDING_TILE_LIMIT): TileCoord[] {
  return coveringTiles(box.west, box.south, box.east, box.north, BUILDING_TILE_ZOOM, lng, lat, limit);
}

/**
 * Below this zoom the drape is highways only (z10 tiles). At and above it,
 * including an oblique city view such as zoom 13.4 pitch 68, the full street
 * grid loads. OpenFreeMap stores that grid as tertiary and minor, not residential.
 */
export const CITY_ROAD_ZOOM = 11.8;

/** Vector-tile zoom for draped roads. 0 means no road tiles. */
export function roadTileZoom(zoom: number): number {
  if (zoom < 8.5) return 0;
  // Motorway through secondary (I-25, US-36, US-287, the state highways).
  if (zoom < CITY_ROAD_ZOOM) return 10;
  // OpenFreeMap's planet snapshot ends at zoom 14. Zoom 15 tiles are empty,
  // which drops both roads and building footprints.
  if (zoom >= 14) return 14;
  if (zoom >= 12.4) return 13;
  return 12;
}

/**
 * How many road tiles to pull. Regional zoom needs the metro highway web.
 * City zoom is the town around the look target. A 160-tile cap sorted toward
 * a west heading filled up with foothill tiles and never drew Longmont.
 */
export function roadTileLimit(zoom: number): number {
  if (zoom < 8.5) return 8;
  if (zoom < CITY_ROAD_ZOOM) return 96;
  if (zoom >= 13) return 64;
  return 48;
}

/**
 * Road tiles for this camera. The center is the look target, so Longmont's
 * own z13 tile is first even when the box runs west to the horizon.
 */
export function roadTilesForView(
  view: { lon: number; lat: number; zoom: number },
  box: LngLatBox,
): TileCoord[] {
  const z = roadTileZoom(view.zoom);
  if (!z) return [];
  return coveringTiles(
    box.west, box.south, box.east, box.north,
    z, view.lon, view.lat, roadTileLimit(view.zoom),
  );
}
