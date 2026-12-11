import {
  BUILDING_FACADE_TEXTURE,
  asphaltColor,
  buildingMaterial,
  edgeColor,
  curbOffsetMeters,
  meterWidthExpression,
  offsetPolyline,
  pointNearPath,
  ribbonPixels,
  roadWidthMeters,
  roofColor,
  wallBands,
  wallTopColor,
} from './cityStyle.ts';
import {
  chunkPairs,
  lampChunkSize,
  limitLamps,
  premultiplyLamp,
  usableGround,
  type NightPoint,
} from './nightPoints.ts';

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(msg);
}

function near(actual: number, expected: number, tol: number, msg: string): void {
  if (Math.abs(actual - expected) > tol) throw new Error(`${msg}: expected ${expected}, got ${actual}`);
}

{
  assert(BUILDING_FACADE_TEXTURE === false, 'buildings stay untextured');
  assert(roadWidthMeters('motorway') === 25, 'motorway is about 25 m');
  assert(roadWidthMeters('primary') === 16, 'primary is about 16 m');
  assert(roadWidthMeters('residential') === 9, 'residential is about 9 m');
  assert(roadWidthMeters('minor') === 9, 'minor streets use the residential width');
  assert(roadWidthMeters('path') === null, 'paths are sidewalks, not asphalt');
  near(curbOffsetMeters(9), 6.5, 1e-9, 'the curb sits 2 m outside a 9 m street');
  const px = ribbonPixels(25, 39.82, 14);
  near(px, 25 / (156543.03392 * Math.cos(39.82 * Math.PI / 180) / 2 ** 14), 1e-6, 'ribbon pixels match meters');
  const expr = meterWidthExpression(25, 39.82) as [string, unknown, unknown, number, number, number, number];
  assert(expr[0] === 'interpolate' && expr[3] === 14 && expr[5] === 18, 'street width tracks zoom 14 to 18');
  assert(expr[4] < expr[6], 'the ribbon grows as the camera zooms in');

  const line: [number, number][] = [[-104.98, 39.816], [-104.98, 39.818]];
  const shifted = offsetPolyline(line, curbOffsetMeters(9));
  const lat = 39.817 * Math.PI / 180;
  const dx = (shifted[0][0] - line[0][0]) * 111320 * Math.cos(lat);
  near(Math.abs(dx), 6.5, 0.35, 'a north-south street offsets its curb sideways');
  assert(pointNearPath(-104.98, 39.816, [[[-104.98005, 39.81602]]], 12, (aLng, aLat, bLng, bLat) => {
    const dy = (bLat - aLat) * 110540;
    const dxm = (bLng - aLng) * 111320 * Math.cos(aLat * Math.PI / 180);
    return Math.hypot(dxm, dy);
  }), 'a nearby footway suppresses the synthetic curb');
  assert(!pointNearPath(-104.98, 39.816, [[[-104.99, 39.84]]], 12, () => 2000), 'a distant path leaves the curb in place');

  const day = wallBands(12, 0, 1);
  const night = wallBands(12, 1, 1);
  const dark = wallBands(12, 1, 0);
  assert(day[day.length - 1].color[0] > roofColor(0)[0], 'day roofs are darker than the walls');
  assert(night[0].color[0] > night[night.length - 1].color[0], 'night uplight is warmer at the base');
  assert(night[night.length - 1].color[0] - dark[dark.length - 1].color[0] < 8, 'the top of a wall stays slate away from the street');
  assert(dark[0].color[0] === wallTopColor(1)[0], 'no spill means no warm base');
  const wall = wallTopColor(1);
  const roof = roofColor(1);
  const edge = edgeColor(1);
  const veil = [2, 6, 15];
  const lamp = [255, 148, 46];
  assert(wall[0] >= 0x2b && wall[0] <= 0x34 && wall[1] >= 0x31 && wall[1] <= 0x3b && wall[2] >= 0x38 && wall[2] <= 0x44, 'night walls are dark slate');
  assert(lum(roof) > lum(wall), 'night roofs are a touch lighter than the walls');
  assert(lum(edge) > lum(wall) && lum(edge) < lum(wall) * 2.6, 'night edges are slightly lighter than the walls');
  assert(lum(wall) > lum(veil) * 8, 'night walls clear the near-black basemap');
  assert(lum(lamp) > lum(roof) * 4 && lum(lamp) > lum(night[0].color) * 2, 'masses and the warm base stay darker than a lamp');
  const dayMat = buildingMaterial(0);
  const nightMat = buildingMaterial(1);
  assert(!dayMat.unlit && dayMat.ambient === 0.64, 'day masses keep the sun material');
  assert(nightMat.unlit === true, 'night masses are unlit so the slate is not crushed');
  assert(asphaltColor(1) !== asphaltColor(0), 'night asphalt is the day street, darkened');
}

function lum(rgb: number[]): number {
  const f = (c: number) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f(rgb[0]) + 0.7152 * f(rgb[1]) + 0.0722 * f(rgb[2]);
}

{
  assert(usableGround(0, 1600) === 1600, 'a sea-level fallback uses the drawn ground');
  assert(usableGround(1622, 1600) === 1622, 'a real sample is kept');
  assert(usableGround(null, 1600) === 1600, 'a miss uses the camera ground');
  assert(usableGround(0, 0) === 0, 'a coast at sea level stays at sea level');
  const lamp = (lng: number): NightPoint => ({
    lng, lat: 39.816, core: [255, 148, 46, 200], halo: [255, 100, 40, 40],
    corePx: 1, haloPx: 2, priority: 1, minZoom: 10,
  });
  const many = Array.from({ length: 1000 }, (_, i) => lamp(-104.98 + i * 0.01));
  const kept = limitLamps(many, { lng: -104.98, lat: 39.816 }, 100);
  assert(kept.length === 100, 'the frame cap holds');
  assert(kept.some((point) => point.lng === -104.98), 'the nearest lamp is kept');
  assert(kept.some((point) => point.lng > -104.98 + 0.5), 'far lamps are thinned, not deleted as a disk');
  assert(lampChunkSize(4096) === 512, 'a low element limit forces small chunks');
  assert(lampChunkSize(null) === 8000, 'a normal GPU uses the 8k chunk');
  const chunks = chunkPairs(many, 40);
  assert(chunks.every((chunk) => chunk.length <= 80), 'each chunk stays inside the pair budget');
  assert(chunks.reduce((sum, chunk) => sum + chunk.length, 0) === many.length, 'chunking keeps every lamp');
  const prem = premultiplyLamp([255, 148, 46, 128]);
  assert(prem[0] < 255 && prem[0] > 100 && prem[3] === 128, 'additive lamps are premultiplied');
}

console.log('city style tests passed');
