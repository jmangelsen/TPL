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

export function perfTime<T>(label: string, fn: () => T, detail = ''): T {
  if (!perfEnabled()) return fn();
  const started = performance.now();
  const result = fn();
  perfMark(label, performance.now() - started, detail);
  return result;
}
