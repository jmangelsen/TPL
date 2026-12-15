/**
 * Label text shared by the basemap and the place notes.
 * A road name keeps the part before the first semicolon.
 * The planning tag never sits on an overhead or transmission circuit.
 */

import { parseVoltageKv } from '../grid3d/voltage';

export const PLANNING_NOTE = 'planning only, not for excavation';

/** Transmission colors start at 69 kV. Those circuits are overhead even when OSM says cable. */
const TRANSMISSION_KV = 69;

export function primaryName(raw: string | null | undefined): string {
  const text = String(raw ?? '');
  const cut = text.indexOf(';');
  return (cut >= 0 ? text.slice(0, cut) : text).trim();
}

/** MapLibre `text-field`: `name` with the ref after `;` removed. */
export function primaryNameField(): unknown[] {
  const raw: unknown[] = ['coalesce', ['get', 'name'], ''];
  const cut: unknown[] = ['index-of', ';', ['coalesce', ['get', 'name'], '']];
  return ['case', ['>=', cut, 0], ['slice', raw, 0, cut], raw];
}

export function showsPlanningTag(way: {
  power?: string | null;
  location?: string | null;
  voltage?: string | null;
}): boolean {
  const power = (way.power || '').toLowerCase();
  const location = (way.location || '').toLowerCase();
  if (power === 'line' || power === 'minor_line') return false;
  if (location === 'overhead' || location === 'overground' || location === 'aerial') return false;
  const kv = parseVoltageKv(way.voltage);
  if (kv != null && kv >= TRANSMISSION_KV) return false;
  if (power === 'cable' || power === 'minor_cable') return true;
  if (location === 'underground' || location === 'underwater') return true;
  if (power === 'pipeline' || power === 'fibre' || power === 'fiber') return true;
  return false;
}

function meters(aLng: number, aLat: number, bLng: number, bLat: number): number {
  const lat = ((aLat + bLat) / 2) * Math.PI / 180;
  const dx = (bLng - aLng) * 111320 * Math.cos(lat);
  const dy = (bLat - aLat) * 110540;
  return Math.hypot(dx, dy);
}

/**
 * One label per name inside `radiusM`. A different name closer than 55 m
 * yields so two boxes cannot stack and clip each other.
 */
export function dedupeLabels<T extends { lng: number; lat: number; text: string }>(
  rows: T[],
  radiusM = 500,
): T[] {
  const kept: T[] = [];
  for (const row of rows) {
    const name = row.text.trim().toLowerCase();
    if (!name) continue;
    const clash = kept.some((other) => {
      const same = other.text.trim().toLowerCase() === name;
      const dist = meters(other.lng, other.lat, row.lng, row.lat);
      return same ? dist <= radiusM : dist <= 55;
    });
    if (clash) continue;
    kept.push(row);
  }
  return kept;
}
