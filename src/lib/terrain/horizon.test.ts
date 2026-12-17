import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  apparentHeightM,
  buildSkyline,
  earthDropM,
  HORIZON_M,
  parseBuildingHeightM,
  parseElevation,
  parseHorizon,
  peakLabel,
  selectPeaks,
  selectSkyline,
  skylineOpacity,
  type HorizonBuilding,
  type HorizonPeak,
} from './horizon.ts';
import { HYPSO_STOPS, hypsometricExpression } from './rangeRelief.ts';
import { RIDGE_HIGHLIGHT } from './hillshade.ts';
import { coverTileSize, DISTANT_TERRAIN_ZOOM_BOOST } from './terrainLod.ts';

test('curvature drop matches a spherical earth and skylines stay visible', () => {
  assert.equal(earthDropM(0), 0);
  const denver = earthDropM(33 * 1609.344);
  assert.ok(denver > 180 && denver < 260, `denver drop ${denver}`);
  const full = apparentHeightM(212, 33 * 1609.344);
  assert.ok(full < 212, 'a distant crown is shortened');
  assert.ok(full >= 212 * 0.45, 'the skyline is not buried');
  const far = apparentHeightM(80, HORIZON_M);
  assert.ok(far >= 18, 'a building at 75 miles is still drawn');
  assert.ok(skylineOpacity(0) > skylineOpacity(HORIZON_M));
  assert.ok(skylineOpacity(HORIZON_M) >= 0.3);
});

test('elevation tags keep feet when OSM stored feet and convert meters', () => {
  const feet = parseElevation('14259 ft');
  assert.equal(feet?.feet, 14259);
  assert.ok(feet && Math.abs(feet.meters - 4346) < 2);
  const meters = parseElevation('4346');
  assert.equal(meters?.feet, 14259);
  assert.equal(peakLabel({ name: 'Longs Peak', feet: 14259 }), 'Longs Peak 14,259 ft');
  assert.equal(peakLabel({ name: 'Flatirons', feet: null }), 'Flatirons');
});

test('building height accepts meters, feet, and levels', () => {
  assert.equal(parseBuildingHeightM({ height: '212' }), 212);
  assert.ok(Math.abs((parseBuildingHeightM({ height: '140 ft' }) ?? 0) - 42.67) < 0.2);
  assert.equal(parseBuildingHeightM({ height: '12' }), null);
  assert.equal(parseBuildingHeightM({ 'building:levels': '15' }), 48);
});

test('peaks inside 75 miles stay, and named Front Range summits are kept', () => {
  const longs: HorizonPeak = {
    id: 'peak/1', lng: -105.615, lat: 40.255, name: 'Longs Peak', eleM: 4346, feet: 14259, kind: 'peak',
  };
  const flatirons: HorizonPeak = {
    id: 'ridge/2', lng: -105.293, lat: 39.988, name: 'Flatirons', eleM: null, feet: null, kind: 'ridge',
  };
  const far: HorizonPeak = {
    id: 'peak/3', lng: -105.1, lat: 41.6, name: 'Far Peak', eleM: 3000, feet: 9843, kind: 'peak',
  };
  const kept = selectPeaks([far, flatirons, longs], -105.101, 40.167);
  assert.ok(kept.some((peak) => peak.name === 'Longs Peak'));
  assert.ok(kept.some((peak) => peak.name === 'Flatirons'));
  assert.equal(kept.some((peak) => peak.name === 'Far Peak'), false);
});

test('overpass payload becomes peaks and a low-poly skyline', () => {
  const ring = Array.from({ length: 20 }, (_, i) => {
    const a = (i / 20) * Math.PI * 2;
    return { lon: -104.99 + Math.cos(a) * 0.001, lat: 39.74 + Math.sin(a) * 0.001 };
  });
  const pack = parseHorizon({
    elements: [
      { type: 'node', id: 9, lon: -105.615, lat: 40.255, tags: { natural: 'peak', name: 'Longs Peak', ele: '4346', 'ele:ft': '14259' } },
      { type: 'way', id: 4, tags: { natural: 'ridge', name: 'Flatirons' }, geometry: [{ lon: -105.3, lat: 39.99 }, { lon: -105.29, lat: 39.99 }, { lon: -105.29, lat: 40.0 }] },
      { type: 'way', id: 8, tags: { building: 'yes', height: '212', name: 'Republic Plaza' }, geometry: ring },
      { type: 'way', id: 8, tags: { building: 'yes', height: '212' }, geometry: ring },
    ],
  });
  assert.equal(pack.peaks.filter((peak) => peak.name === 'Longs Peak')[0].feet, 14259);
  assert.ok(pack.peaks.some((peak) => peak.name === 'Flatirons' && peak.kind === 'ridge'));
  assert.equal(pack.buildings.length, 1);
  assert.ok(pack.buildings[0].ring.length <= 6);
  assert.equal(pack.buildings[0].heightM, 212);
});

test('a phone frame keeps at most 120 far towers and skips the near city', () => {
  const buildings: HorizonBuilding[] = Array.from({ length: 800 }, (_, i) => {
    const city = Math.floor(i / 40);
    const lng = -105.1 + (city % 5) * 0.2 + (i % 7) * 0.0004;
    const lat = 40.16 + Math.floor(city / 5) * 0.15;
    return {
      id: `way/${i}`,
      ring: [[lng, lat], [lng + 0.0002, lat], [lng + 0.0002, lat + 0.0002]],
      heightM: 40 + (i % 50),
      lng,
      lat,
      name: `Tower ${i}`,
    };
  });
  const started = performance.now();
  const picked = selectSkyline(buildings, -105.101, 40.167, 4000);
  const elapsed = performance.now() - started;
  assert.ok(picked.length <= 120);
  assert.ok(picked.every((row) => row.heightM >= 40));
  assert.ok(elapsed < 40, `select ${elapsed.toFixed(1)} ms`);
  const draws = buildSkyline(picked, -105.101, 40.167, 4000, 0, () => 1520);
  assert.ok(draws.length > 0);
  assert.ok(draws.every((row) => row.heightM >= 18 && row.ring[0][2] === 1520));
  const missing = buildSkyline(picked.slice(0, 3), -105.101, 40.167, 0, 0, () => null);
  assert.equal(missing.length, 0);
});

test('hypsometry leaves the plains clear and snows only the highest peaks', () => {
  const plains = HYPSO_STOPS.find(([stop]) => stop === 1600);
  const forest = HYPSO_STOPS.find(([stop]) => stop === 2700);
  const rock = HYPSO_STOPS.find(([stop]) => stop === 3700);
  const snow = HYPSO_STOPS.find(([stop]) => stop >= 3900);
  assert.ok(plains && plains[1].endsWith('0)'));
  assert.ok(forest && /34,\s*68,\s*38/.test(forest[1]));
  assert.ok(rock && !/228|246/.test(rock[1]));
  assert.ok(snow && /228|246/.test(snow[1]));
  const voidStop = HYPSO_STOPS.find(([stop]) => stop >= 5000);
  assert.ok(voidStop && /,\s*0\)$/.test(voidStop[1]), 'a void elevation does not paint snow');
  const expr = hypsometricExpression();
  assert.equal(expr[0], 'interpolate');
  assert.ok(expr.includes(3950));
  assert.ok(!expr.includes(3500));
  assert.ok(!HYPSO_STOPS.some(([stop, color]) => stop < 3900 && /22[0-9],\s*23[0-9],\s*22[0-9]/.test(color)));
  assert.match(RIDGE_HIGHLIGHT, /0\.\d+\)$/);
  const alpha = Number(RIDGE_HIGHLIGHT.match(/,\s*([0-9.]+)\)$/)?.[1]);
  assert.ok(alpha < 0.35, `highlight alpha ${alpha}`);
});

test('horizon cover stays the same size as the drape so no skirt opens', () => {
  assert.equal(DISTANT_TERRAIN_ZOOM_BOOST, 0);
  assert.equal(coverTileSize(512), 512);
  assert.equal(coverTileSize(256), 256);
});
