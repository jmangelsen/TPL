import type { FeatureCollection, LineString } from 'geojson';
import { feetToMeters, metersToFeet, offsetMeters } from './analysis';

type Corner = { v: number; p: [number, number] };

function lerp(a: Corner, b: Corner, level: number): [number, number] {
  const span = b.v - a.v;
  const t = span === 0 ? 0.5 : (level - a.v) / span;
  return [a.p[0] + (b.p[0] - a.p[0]) * t, a.p[1] + (b.p[1] - a.p[1]) * t];
}

/** Line segments where a single cell crosses `level`. Corners are NW, NE, SE, SW. */
export function cellContour(level: number, nw: Corner, ne: Corner, se: Corner, sw: Corner): [number, number][][] {
  let mask = 0;
  if (nw.v >= level) mask |= 8;
  if (ne.v >= level) mask |= 4;
  if (se.v >= level) mask |= 2;
  if (sw.v >= level) mask |= 1;
  if (mask === 0 || mask === 15) return [];
  const top = lerp(nw, ne, level);
  const right = lerp(ne, se, level);
  const bottom = lerp(sw, se, level);
  const left = lerp(nw, sw, level);
  const pair = (a: [number, number], b: [number, number]): [number, number][][] => [[a, b]];
  switch (mask) {
    case 1: return pair(left, bottom);
    case 2: return pair(bottom, right);
    case 3: return pair(left, right);
    case 4: return pair(top, right);
    case 5: return (nw.v + se.v) / 2 >= level ? [pair(top, right)[0], pair(left, bottom)[0]] : [pair(top, left)[0], pair(bottom, right)[0]];
    case 6: return pair(top, bottom);
    case 7: return pair(top, left);
    case 8: return pair(top, left);
    case 9: return pair(top, bottom);
    case 10: return (nw.v + se.v) / 2 >= level ? [pair(top, left)[0], pair(bottom, right)[0]] : [pair(top, right)[0], pair(left, bottom)[0]];
    case 11: return pair(top, right);
    case 12: return pair(left, right);
    case 13: return pair(bottom, right);
    case 14: return pair(left, bottom);
    default: return [];
  }
}

/**
 * Contours of a north-up elevation grid. `values[0]` is the northern row.
 * `origin` is the northwest corner. `cellM` is the spacing in metres.
 */
export function contourGeoJSON(
  values: number[][],
  origin: [number, number],
  cellM: number,
  intervalFt: number,
): FeatureCollection<LineString> {
  const intervalM = feetToMeters(intervalFt);
  const features: FeatureCollection<LineString>['features'] = [];
  if (intervalM <= 0 || values.length < 2 || (values[0]?.length ?? 0) < 2) {
    return { type: 'FeatureCollection', features };
  }
  let min = Infinity;
  let max = -Infinity;
  for (const row of values) {
    for (const v of row) {
      if (v < min) min = v;
      if (v > max) max = v;
    }
  }
  const at = (col: number, row: number): [number, number] => offsetMeters(origin[0], origin[1], col * cellM, -row * cellM);
  const first = Math.ceil(min / intervalM) * intervalM;
  let stop = false;
  for (let level = first; level < max && !stop; level += intervalM) {
    const ft = Math.round(metersToFeet(level));
    for (let r = 0; r < values.length - 1 && !stop; r++) {
      for (let c = 0; c < values[r].length - 1; c++) {
        const nw = { v: values[r][c], p: at(c, r) };
        const ne = { v: values[r][c + 1], p: at(c + 1, r) };
        const se = { v: values[r + 1][c + 1], p: at(c + 1, r + 1) };
        const sw = { v: values[r + 1][c], p: at(c, r + 1) };
        if (![nw.v, ne.v, se.v, sw.v].every((v) => Number.isFinite(v))) continue;
        for (const seg of cellContour(level, nw, ne, se, sw)) {
          features.push({
            type: 'Feature',
            properties: { ft, m: Math.round(level) },
            geometry: { type: 'LineString', coordinates: seg },
          });
          if (features.length > 2400) {
            stop = true;
            break;
          }
        }
      }
    }
  }
  return { type: 'FeatureCollection', features };
}
