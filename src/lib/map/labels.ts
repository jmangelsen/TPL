/**
 * Label text shared by the basemap and the place notes.
 * A road name keeps the part before the first semicolon.
 * The planning tag never sits on an overhead or transmission circuit.
 */

import { parseVoltageKv } from '../grid3d/voltage';

export const PLANNING_NOTE = 'planning only, not for excavation';

/**
 * Minor street names. Past this distance an oblique view stacks them on the
 * same pixels (Hygiene over N 75th). Place names are not limited by it.
 */
export const STREET_LABEL_RANGE_M = 1800;

export function streetLabelVisible(distanceM: number, kind: string): boolean {
  if (kind !== 'road') return true;
  return Number.isFinite(distanceM) && distanceM >= 0 && distanceM <= STREET_LABEL_RANGE_M;
}

/**
 * Substation and plant notes sit off the conductor. The offset is ems below
 * the anchor, wide enough that "Meadow Substation" stays one line and the
 * glyphs clear the wire.
 */
export const PLACE_NOTE_OFFSET: [number, number] = [0.9, 2.8];
export const PLACE_NOTE_HALO_PX = 4;

/**
 * Screen point of the chip, not the ground anchor. The symbol is anchored at
 * the top of the glyphs and shifted by {@link PLACE_NOTE_OFFSET} ems, so a
 * street box built on the anchor misses the chip and both labels draw.
 */
export function placeNoteAnchor(x: number, y: number, sizePx: number): { x: number; y: number } {
  const size = sizePx > 0 ? sizePx : 12;
  return {
    x: x + PLACE_NOTE_OFFSET[0] * size,
    y: y + PLACE_NOTE_OFFSET[1] * size + size * 0.5,
  };
}
export const PLACE_NOTE_LIFT_M = 16;
export const PLACE_NOTE_MAX_WIDTH_EM = 16;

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
 * One label per name inside `radiusM`. A different name closer than `otherM`
 * yields so two boxes cannot stack and clip each other.
 */
export function dedupeLabels<T extends { lng: number; lat: number; text: string }>(
  rows: T[],
  radiusM = 500,
  otherM = 55,
): T[] {
  const kept: T[] = [];
  for (const row of rows) {
    const name = row.text.trim().toLowerCase();
    if (!name) continue;
    const clash = kept.some((other) => {
      const same = other.text.trim().toLowerCase() === name;
      const dist = meters(other.lng, other.lat, row.lng, row.lat);
      return same ? dist <= radiusM : dist <= otherM;
    });
    if (clash) continue;
    kept.push(row);
  }
  return kept;
}

/** Individual "unmapped structures" notes stay off below this zoom. */
export const UNMAPPED_MIN_ZOOM = 16;
/** One subtle chip. The line itself stays; the words do not tile the view. */
export const UNMAPPED_ON_SCREEN = 1;
const UNMAPPED_TEXT = 'unmapped structures';

/**
 * Named notes (substations, plants, planning tags) keep a wide gap so they
 * do not stack on each other. Unmapped-structure chips are hidden below
 * z15 and never more than a few, even when the view is full of them.
 * Pass the closest rows first so the cap keeps the ones near the camera.
 */
export function selectPlaceLabels<T extends { lng: number; lat: number; text: string; kind?: string }>(
  rows: T[],
  zoom: number,
): T[] {
  const unmapped: T[] = [];
  const named: T[] = [];
  for (const row of rows) {
    const text = row.text.trim().toLowerCase();
    if (!text) continue;
    if ((row.kind ?? 'named') === 'unmapped' || text === UNMAPPED_TEXT) unmapped.push(row);
    else named.push(row);
  }
  const spaced = dedupeLabels(named, 360, 120);
  if (zoom < UNMAPPED_MIN_ZOOM) return spaced;
  const structures = dedupeLabels(unmapped, 900, 900).slice(0, UNMAPPED_ON_SCREEN);
  return dedupeLabels([...spaced, ...structures], 200, 120);
}
