import {
  BUILDING_FACADE_TEXTURE,
  asphaltColor,
  laneCount,
  roadCasingColor,
  buildingMaterial,
  farBuildingColor,
  farBuildingMaterial,
  BASEMAP_WATER,
  BASEMAP_WATERWAY,
  WATER_EDGE,
  WATER_FILL,
  WATERWAY_COLOR,
  waterBodyColor,
  waterClock,
  basemapWaterwayWidth,
  waterwayWidthPx,
  edgeColor,
  curbOffsetMeters,
  offsetPolyline,
  pointNearPath,
  ribbonPixels,
  ribbonWidthM,
  ribbonWidthScale,
  roadMinPixels,
  roadWidthMeters,
  settledRoadNight,
  visibleMassRadiusM,
  conflictsWithVoltage,
  nightRoadRgb,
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
  assert(laneCount('2;3') === 3 && laneCount(2) === 2 && laneCount('') === null, 'a split lane tag keeps the wider carriageway');
  assert(roadWidthMeters('primary', 4) > roadWidthMeters('residential'), 'a four-lane arterial is wider than a residential street');
  assert((roadWidthMeters('motorway', 2) ?? 0) >= 11, 'a divided motorway carriageway stays a highway width');
  assert((roadWidthMeters('primary', 2) ?? 0) > (roadWidthMeters('residential') ?? 0), 'a two-lane primary stays wider than a neighborhood street');
  assert(!conflictsWithVoltage(roadCasingColor(0)) && !conflictsWithVoltage(roadCasingColor(1)), 'the casing is not a voltage color');
  assert(roadCasingColor(1) !== roadCasingColor(0), 'night casing is the day casing, darkened');
  const nightEdge = Number.parseInt(roadCasingColor(1).slice(1), 16);
  assert(((nightEdge >> 16) & 255) > (nightEdge & 255), 'night casing stays warm, not a black or blue ghost');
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
  assert(farDay[0] > 145 && farDay[0] < 185 && farDay[1] > 135 && farDay[1] < 175, 'a distant day mass is a muted building gray, not cream');
  assert(!farMat.unlit && farMat.ambient >= 0.5 && farMat.shininess <= 4 && farMat.specularColor[0] < 40, 'distant day masses take a soft shade without a white face');
  assert(farBuildingMaterial(1).unlit === true, 'distant night masses stay unlit');
  const farNight = farBuildingColor(1);
  assert(farNight[0] > 70 && farNight[0] < 120 && farNight[0] > farNight[2] + 12, 'distant night masses are a dim warm tone, not a light grey slab and not black');
  const hex = (c: [number, number, number, number]) => `#${c.slice(0, 3).map((n) => n.toString(16).padStart(2, '0')).join('')}`;
  assert(!conflictsWithVoltage(hex(WATER_FILL)) && !conflictsWithVoltage(hex(WATERWAY_COLOR)), 'water stays out of the voltage yellow and orange');
  assert(WATER_FILL[2] > WATER_FILL[0] + 50 && WATER_FILL[0] > 60 && WATER_FILL[3] > 180 && WATER_FILL[3] < 235, 'lakes are a light natural blue, not an opaque navy slab');
  assert(waterClock(0) === 'day' && waterClock(0.4) === 'dusk' && waterClock(1) === 'night', 'water follows day, dusk, and night');
  const duskLake = waterBodyColor(0.4).fill;
  const nightLake = waterBodyColor(1).fill;
  assert(nightLake[2] < 70 && nightLake[0] < 30 && nightLake[2] > nightLake[0] + 20, 'night water is a dark blue');
  assert(duskLake[2] < WATER_FILL[2] && duskLake[2] > nightLake[2], 'dusk water sits between day and night');
  assert(!conflictsWithVoltage(hex(duskLake)) && !conflictsWithVoltage(hex(nightLake)), 'dusk and night water stay off the voltage hues');
  assert(!conflictsWithVoltage(BASEMAP_WATER) && !conflictsWithVoltage(BASEMAP_WATERWAY), 'basemap water stays out of the voltage yellow and orange');
  const basemapLake = Number.parseInt(BASEMAP_WATER.slice(1), 16);
  assert(((basemapLake >> 16) & 255) > 40 && (basemapLake & 255) > 100, 'basemap lakes are a lighter blue, not the near-black navy');
  const at13 = (basemapWaterwayWidth() as unknown[])[6] as unknown[];
  const river = at13[at13.indexOf('river') + 1] as number;
  const ditch = at13[at13.indexOf('ditch') + 1] as number;
  assert(ditch < river && river < 3.4, 'a basemap river at city zoom is thinner than the old band, and a ditch is thinner still');
  assert(WATER_EDGE[0] > WATER_FILL[0] && WATER_EDGE[3] < 180, 'the shoreline is a softer, lighter edge');
  assert(WATERWAY_COLOR[2] > WATERWAY_COLOR[0], 'waterways stay blue');
  const chroma = Math.max(WATERWAY_COLOR[0], WATERWAY_COLOR[1], WATERWAY_COLOR[2]) - Math.min(WATERWAY_COLOR[0], WATERWAY_COLOR[1], WATERWAY_COLOR[2]);
  assert(chroma < 80, 'waterway saturation is down a notch');
  assert(waterwayWidthPx('ditch', 12) < waterwayWidthPx('canal', 12), 'a ditch stays thinner than a canal');
  assert(waterwayWidthPx('canal', 12) < waterwayWidthPx('river', 12), 'a canal stays thinner than a river');
  assert(waterwayWidthPx('river', 11) < waterwayWidthPx('river', 16), 'a river thins at regional zoom');
  assert(waterwayWidthPx('canal', 13) < 2.2, 'a canal at city zoom is a thin line');
  assert(waterwayWidthPx('river', 13) < 3.4, 'a river at city zoom is not a band');
  assert(asphaltColor(1) !== asphaltColor(0), 'night asphalt is the day street, darkened');
  const nightPrimary = nightRoadRgb('primary');
  const nightStreet = nightRoadRgb('residential');
  assert(streetColor('primary', 1) === `#${nightPrimary.map((n) => n.toString(16).padStart(2, '0')).join('')}`, 'a night arterial is the lit asphalt, not the day gray');
  assert(nightPrimary[0] > nightStreet[0] && nightStreet[0] > 90 && nightStreet[0] < 170, 'night streets are a dark warm surface, not a pale beige line');
  assert(nightPrimary[0] > nightPrimary[2] && nightPrimary[2] > 70 && nightPrimary[0] < 180, 'night asphalt is warm and dark, not a voltage yellow or a pale fill');
  assert(!conflictsWithVoltage(streetColor('primary', 1)) && !conflictsWithVoltage(streetColor('residential', 1)), 'lit roads are not a voltage color');
  const held = streetColor('primary', settledRoadNight(0, true));
  assert(held === streetColor('primary', 1), 'a follow-up pass after night settles keeps the warm asphalt');
  assert(streetColor('residential', settledRoadNight(0, false)) !== held, 'day is allowed to return only when night is not locked');
  const dayRes = streetColor('residential', 0);
  const dayNum = Number.parseInt(dayRes.slice(1), 16);
  const dayR = (dayNum >> 16) & 255;
  const dayB = dayNum & 255;
  assert((dayR + ((dayNum >> 8) & 255) + dayB) / 3 > 170 && dayB >= dayR, 'day streets are light cool gray, readable on the near-black land');
  const street13 = roadMinPixels('residential', 13.4);
  const street15 = roadMinPixels('residential', 15.2);
  assert(street13.fill >= 2 && street13.casing > street13.fill + 1, 'z13 gives a neighborhood street a pixel floor and a wider casing');
  assert(roadMinPixels('primary', 13.4).fill > street13.fill, 'an arterial is wider on screen than a residential street');
  assert(street15.fill < 1 && street15.fill < street13.fill, 'close zoom drops the pixel floor and uses the meter width');
  assert(streetColor('primary', 0) !== streetColor('residential', 0), 'day arterials stay a different gray from neighborhood streets');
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
