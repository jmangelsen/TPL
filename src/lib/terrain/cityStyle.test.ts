import {
  BUILDING_FACADE_TEXTURE,
  asphaltColor,
  buildingMaterial,
  farBuildingColor,
  farBuildingMaterial,
  edgeColor,
  curbOffsetMeters,
  offsetPolyline,
  pointNearPath,
  ribbonPixels,
  ribbonWidthM,
  ribbonWidthScale,
  roadWidthMeters,
  visibleMassRadiusM,
  conflictsWithVoltage,
  roofColor,
  streetColor,
  wallBands,
  wallTopColor,
} from './cityStyle.ts';
import { isRegionalShield } from '../gridTheme.ts';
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
  assert(roadWidthMeters('motorway') === 13, 'a motorway carriageway is about 13 m');
  assert(roadWidthMeters('trunk') === 16, 'a trunk road is about 16 m');
  assert(roadWidthMeters('primary') === 14, 'a primary road is about 14 m');
  assert(roadWidthMeters('secondary') === 12, 'a secondary road is about 12 m');
  assert(roadWidthMeters('residential') === 8, 'residential is about 8 m');
  assert(roadWidthMeters('minor') === 8, 'minor streets use the residential width');
  assert(roadWidthMeters('service') === 6, 'a service road stays a driveway');
  assert(roadWidthMeters('path') === null, 'paths are sidewalks, not asphalt');
  assert(ribbonWidthM('residential', 14, 1) === 8, 'width is meters at a far zoom');
  assert(ribbonWidthM('residential', 18, 5) === ribbonWidthM('residential', 14, 1), 'width ignores zoom and relief');
  assert(ribbonWidthM('motorway', 16.4, 5) === 13, 'a motorway stays 13 m at 5× relief');
  assert(ribbonWidthM('primary', 12, 1) === 14, 'an arterial stays in meters when the camera is close');
  near(curbOffsetMeters(8), 6, 1e-9, 'the curb sits 2 m outside an 8 m street');
  const px = ribbonPixels(8, 39.75, 14);
  near(px, 8 / (156543.03392 * Math.cos(39.75 * Math.PI / 180) / 2 ** 14), 1e-6, 'nadir pixels match meters');
  assert(px < 2, 'a residential street is under two pixels at z14 and still 8 m');
  assert(ribbonPixels(8, 39.75, 18) > px * 8, 'pixels grow with zoom; the meter width does not');
  const scale = ribbonWidthScale(39.75);
  near(scale, Math.cos(39.75 * Math.PI / 180), 1e-9, 'the stroke scale cancels the extra latitude factor');
  assert(scale > 0.7 && scale < 1, 'Denver latitude only narrows the stroke');
  assert(Math.abs(ribbonWidthScale(0) - 1) < 1e-9, 'the equator needs no latitude correction');

  const line: [number, number][] = [[-104.98, 39.816], [-104.98, 39.818]];
  const shifted = offsetPolyline(line, curbOffsetMeters(8));
  const lat = 39.817 * Math.PI / 180;
  const dx = (shifted[0][0] - line[0][0]) * 111320 * Math.cos(lat);
  near(Math.abs(dx), 6, 0.35, 'a north-south street offsets its curb sideways');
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
  assert(!dayMat.unlit && dayMat.ambient === 0.42 && dayMat.shininess === 4, 'day masses keep the sun, without a specular face that blows out white');
  assert(dayMat.specularColor[0] < 80, 'day specular stays dim so a flat roof is not a mirror');
  assert(nightMat.unlit === true, 'night masses are unlit so the slate is not crushed');
  const farDay = farBuildingColor(0);
  const farMat = farBuildingMaterial(0);
  assert(farDay[0] > 190 && farDay[1] > 180, 'a distant day mass stays a readable building color');
  assert(farMat.unlit === true && farMat.shininess <= 4, 'distant masses are not a metallic shaded slab');
  assert(farBuildingMaterial(1).unlit === true, 'distant night masses stay unlit');
  assert(farBuildingColor(1)[0] > 90, 'distant night masses are lighter than the basemap');
  assert(asphaltColor(1) !== asphaltColor(0), 'night asphalt is the day street, darkened');
  for (const cls of ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'residential']) {
    assert(!conflictsWithVoltage(streetColor(cls, 0)), `${cls} is not a voltage yellow or orange`);
  }
  assert(conflictsWithVoltage('#E2C14A') && conflictsWithVoltage('#E07A2F'), 'the voltage yellow and orange still match the guard');
  assert(isRegionalShield('I 25') && isRegionalShield('US 287') && isRegionalShield('US 36') && isRegionalShield('SH 119') && isRegionalShield('I 70'), 'the regional shields are the named highways');
  assert(isRegionalShield('I 25;US 87'), 'a compound ref still matches');
  assert(!isRegionalShield('I 76'), 'a different interstate is not in this set');

  const nadir = visibleMassRadiusM(14, 0, 40.17, 1280, 800);
  const oblique = visibleMassRadiusM(13.4, 68, 40.17, 1280, 800);
  assert(oblique > nadir, 'a pitched city view reaches farther than the same zoom looking down');
  assert(oblique > 6000, 'Longmont at z13.4 and 68° is more than a downtown disk');
  assert(visibleMassRadiusM(16, 60, 40.17, 1280, 800) < oblique, 'zooming in shrinks the ground the frame covers');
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
