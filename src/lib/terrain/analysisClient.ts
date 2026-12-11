import type { FeatureCollection, LineString } from 'geojson';
import { contourGeoJSON } from './contours';
import { shadePixels } from './shade';
import type { AnalysisRequest } from './analysis.worker';

export interface AnalysisJob {
  values: number[][];
  origin: [number, number];
  cellM: number;
  intervalFt: number;
  shade: 'off' | 'slope' | 'aspect';
  pitch: number;
}

export interface AnalysisResult {
  contours: FeatureCollection<LineString>;
  pixels: Uint8ClampedArray | null;
}

type Pending = {
  resolve: (result: AnalysisResult) => void;
  reject: (err: Error) => void;
  timer: number;
};

let worker: Worker | null = null;
let seq = 0;
const pending = new Map<number, Pending>();

function fallback(job: AnalysisJob): AnalysisResult {
  return {
    contours: contourGeoJSON(job.values, job.origin, job.cellM, job.intervalFt),
    pixels: job.shade === 'off' ? null : shadePixels(job.values, job.cellM, job.pitch, job.shade),
  };
}

function ensureWorker(): Worker | null {
  if (typeof Worker === 'undefined') return null;
  if (worker) return worker;
  try {
    worker = new Worker(new URL('./analysis.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (event: MessageEvent<AnalysisResult & { id: number }>) => {
      const wait = pending.get(event.data.id);
      if (!wait) return;
      pending.delete(event.data.id);
      window.clearTimeout(wait.timer);
      wait.resolve({ contours: event.data.contours, pixels: event.data.pixels });
    };
    worker.onerror = () => {
      for (const wait of pending.values()) {
        window.clearTimeout(wait.timer);
        wait.reject(new Error('terrain worker failed'));
      }
      pending.clear();
      worker = null;
    };
    return worker;
  } catch {
    return null;
  }
}

/** Contours and the slope image. The worker is preferred; the main thread is the fallback. */
export function analyzeTerrain(job: AnalysisJob): Promise<AnalysisResult> {
  const handle = ensureWorker();
  if (!handle) return Promise.resolve(fallback(job));
  const id = ++seq;
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      pending.delete(id);
      resolve(fallback(job));
    }, 2500);
    pending.set(id, { resolve, reject, timer });
    const msg: AnalysisRequest = { id, ...job };
    try {
      handle.postMessage(msg);
    } catch {
      window.clearTimeout(timer);
      pending.delete(id);
      resolve(fallback(job));
    }
  });
}
