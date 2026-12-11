import { contourGeoJSON } from './contours';
import { shadePixels } from './shade';

export interface AnalysisRequest {
  id: number;
  values: number[][];
  origin: [number, number];
  cellM: number;
  intervalFt: number;
  shade: 'off' | 'slope' | 'aspect';
  pitch: number;
}

addEventListener('message', (event: MessageEvent<AnalysisRequest>) => {
  const msg = event.data;
  const contours = contourGeoJSON(msg.values, msg.origin, msg.cellM, msg.intervalFt);
  const pixels = msg.shade === 'off' ? null : shadePixels(msg.values, msg.cellM, msg.pitch, msg.shade);
  const post = postMessage as (data: unknown, transfer?: Transferable[]) => void;
  const transfer: Transferable[] = [];
  if (pixels) transfer.push(pixels.buffer);
  post({ id: msg.id, contours, pixels }, transfer);
});
