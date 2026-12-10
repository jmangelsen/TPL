import { OUTAGE_BANNER_THRESHOLDS } from './thresholds';

const mountain = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Denver',
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});

/** Clock time in Mountain Time. The label is MT, which covers MST and MDT. */
export function formatMountainTime(iso: string | null | undefined): string {
  if (!iso) return 'unknown';
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return 'unknown';
  return `${mountain.format(new Date(t))} MT`;
}

export function isStale(iso: string | null | undefined, now = Date.now()): boolean {
  if (!iso) return true;
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return true;
  return now - t > OUTAGE_BANNER_THRESHOLDS.staleAfterMs;
}

export function isExpired(iso: string | null | undefined, now = Date.now()): boolean {
  if (!iso) return false;
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return false;
  return t <= now;
}
