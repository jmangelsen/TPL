/** Flat popup payload. Deck objects hold it directly. MapLibre features store `gid` and look it up. */

export type GridKind = 'tower' | 'wire' | 'turbine' | 'solar' | 'plant';

export type GridRecord = {
  id: string;
  kind: GridKind;
  title: string;
  subtitle?: string;
  accent: string;
  tag?: { label: string; color: string };
  rows: { label: string; value: string | null; hint?: string }[];
  badges: { label: string; href?: string }[];
  explainer: string;
  lngLat: [number, number];
};

const records = new Map<string, GridRecord>();

export function rememberGridRecords(next: GridRecord[]): void {
  records.clear();
  for (const record of next) records.set(record.id, record);
}

export function lookupGridRecord(id: string | null | undefined): GridRecord | null {
  if (!id) return null;
  return records.get(id) ?? null;
}

export function clearGridRecords(): void {
  records.clear();
}
