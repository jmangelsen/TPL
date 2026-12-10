import { TERRAIN_MAX_ZOOM, TERRAIN_TILES } from './dem';

const cache = new Map<string, ImageData>();
const MAX_CACHE = 32;

function tilePixel(lng: number, lat: number, z: number) {
  const n = 2 ** z;
  const xFloat = ((lng + 180) / 360) * n;
  const latRad = (lat * Math.PI) / 180;
  const yFloat = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
  const x = Math.floor(xFloat);
  const y = Math.floor(yFloat);
  return {
    x,
    y,
    px: Math.min(255, Math.max(0, Math.floor((xFloat - x) * 256))),
    py: Math.min(255, Math.max(0, Math.floor((yFloat - y) * 256))),
  };
}

function loadTile(z: number, x: number, y: number): Promise<HTMLImageElement> {
  const url = TERRAIN_TILES.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y));
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('terrain tile failed'));
    img.src = url;
  });
}

/** Decode one terrarium pixel. Height in meters. Null when the tile cannot be read. */
export async function elevationMeters(lng: number, lat: number, zoom: number): Promise<number | null> {
  const z = Math.min(TERRAIN_MAX_ZOOM, Math.max(4, Math.round(zoom)));
  const { x, y, px, py } = tilePixel(lng, lat, z);
  const key = `${z}/${x}/${y}`;
  let data = cache.get(key);
  if (!data) {
    let img: HTMLImageElement;
    try {
      img = await loadTile(z, x, y);
    } catch {
      return null;
    }
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0);
    data = ctx.getImageData(0, 0, 256, 256);
    cache.set(key, data);
    if (cache.size > MAX_CACHE) {
      const oldest = cache.keys().next().value;
      if (oldest) cache.delete(oldest);
    }
  }
  const i = (py * 256 + px) * 4;
  const r = data.data[i];
  const g = data.data[i + 1];
  const b = data.data[i + 2];
  if (r === undefined || g === undefined || b === undefined) return null;
  return r * 256 + g + b / 256 - 32768;
}

export function formatElevation(meters: number): string {
  const feet = Math.round(meters * 3.280839895);
  const m = Math.round(meters).toLocaleString('en-US');
  return `${m} m · ${feet.toLocaleString('en-US')} ft`;
}
