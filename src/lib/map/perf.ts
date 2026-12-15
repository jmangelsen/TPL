/**
 * Rebuild timing for an owner-GPU pass. Off unless the map URL has ?perf=1.
 * Logs go to the console as `[perf] <label> <ms>`.
 */

type PerfWindow = Window & { __tplPerf?: boolean };

export function perfEnabled(): boolean {
  if (typeof window === 'undefined') return false;
  const host = window as PerfWindow;
  if (host.__tplPerf == null) {
    host.__tplPerf = new URLSearchParams(window.location.search).get('perf') === '1';
  }
  return host.__tplPerf;
}

export function perfMark(label: string, ms: number, detail = ''): void {
  if (!perfEnabled()) return;
  const tail = detail ? ` ${detail}` : '';
  console.info(`[perf] ${label} ${ms.toFixed(1)} ms${tail}`);
}

/** Samples frame gaps while ?perf=1 is set. Logs every 120 frames. */
export function attachPerfFrames(): void {
  if (!perfEnabled() || typeof window === 'undefined') return;
  const host = window as PerfWindow & { __tplFps?: boolean; __tplFpsStart?: number };
  if (host.__tplFps) return;
  host.__tplFps = true;
  let frames = 0;
  let worst = 0;
  let previous = performance.now();
  host.__tplFpsStart = previous;
  const tick = (now: number) => {
    const gap = now - previous;
    previous = now;
    frames += 1;
    if (frames > 1 && gap > worst) worst = gap;
    if (frames >= 120) {
      const elapsed = now - (host.__tplFpsStart || now);
      const avg = elapsed / Math.max(1, frames - 1);
      console.info(`[perf] frame avg ${avg.toFixed(1)} ms worst ${worst.toFixed(1)} ms (${(1000 / avg).toFixed(1)} fps)`);
      frames = 0;
      worst = 0;
      host.__tplFpsStart = now;
    }
    window.requestAnimationFrame(tick);
  };
  window.requestAnimationFrame(tick);
}

export function perfTime<T>(label: string, fn: () => T, detail = ''): T {
  if (!perfEnabled()) return fn();
  const started = performance.now();
  const result = fn();
  perfMark(label, performance.now() - started, detail);
  return result;
}
