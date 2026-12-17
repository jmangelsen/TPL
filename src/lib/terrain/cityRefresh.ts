/** A counter the night-road fetch bumps so the city scene republishes new horizon lines. */
let revision = 0;
const listeners = new Set<() => void>();

export function cityRefreshRevision(): number {
  return revision;
}

export function bumpCityRefresh(): void {
  revision += 1;
  for (const fn of listeners) fn();
}

export function subscribeCityRefresh(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
