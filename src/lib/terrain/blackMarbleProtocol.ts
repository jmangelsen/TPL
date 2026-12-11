import { addProtocol } from 'maplibre-gl';
import { MARBLE_TILE_PX, renderMarblePixels } from './blackMarble';

const GIBS =
  'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_Black_Marble/default/GoogleMapsCompatible_Level8';

let installed = false;

function gibsUrl(tileUrl: string): string {
  const nums = tileUrl.replace(/^tplmarble:\/\//, '').split(/[/?#]/).filter((part) => /^\d+$/.test(part));
  if (nums.length < 3) throw new Error(`Bad Black Marble tile url: ${tileUrl}`);
  const [z, y, x] = nums;
  return `${GIBS}/${z}/${y}/${x}.png`;
}

async function renderTile(tileUrl: string, signal: AbortSignal): Promise<ImageBitmap> {
  const response = await fetch(gibsUrl(tileUrl), { signal });
  if (!response.ok) throw new Error(`Black Marble tile ${response.status}`);
  const blob = await response.blob();
  const src = await createImageBitmap(blob);
  const canvas = new OffscreenCanvas(MARBLE_TILE_PX, MARBLE_TILE_PX);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    src.close();
    throw new Error('Black Marble canvas unavailable');
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, MARBLE_TILE_PX, MARBLE_TILE_PX);
  src.close();
  const image = ctx.getImageData(0, 0, MARBLE_TILE_PX, MARBLE_TILE_PX);
  image.data.set(renderMarblePixels(image.data, MARBLE_TILE_PX, MARBLE_TILE_PX));
  ctx.putImageData(image, 0, 0);
  return createImageBitmap(canvas);
}

/** Fetch Black Marble, upsample, tone-map, and hand MapLibre an ImageBitmap. */
export function installBlackMarbleProtocol(): void {
  if (installed) return;
  installed = true;
  addProtocol('tplmarble', async (params, abortController) => {
    const data = await renderTile(params.url, abortController.signal);
    return { data };
  });
}
