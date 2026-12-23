import {
  areaStats,
  aspectDegrees,
  feetToMeters,
  profileFromElevations,
  profileStats,
  resampleLine,
  slopeBand,
  clampTerrainExaggeration,
  exaggerationForZoom,
  slopePercentFromNeighbors,
  terrariumCellMeters,
} from './analysis.ts';
import { clampMeshExaggeration } from './meshClamp.ts';
import { contourGeoJSON } from './contours.ts';
import { forgetSavedRelief, reliefOnLoad } from './relief.ts';
import {
  MARBLE_OPACITY_CAP,
  emissiveLineColor,
  nightVeilOpacity,
  renderMarblePixels,
  toneMapPixel,
  viirsLayerOpacity,
  viirsZoomFade,
} from './blackMarble.ts';
import {
  capByTile,
  capLampRadius,
  cityRadianceFromLuma,
  distanceOpacity,
  horizonSeam,
  keepLamp,
  lampPoolScale,
  lampRadiusCap,
  lampSpriteRadius,
  midZoomDim,
  lampGain,
  lampReach,
  lodScale,
  marbleBeyondLamps,
  pointLightsOn,
  pointsAlongLine,
  radianceUnitFromLuma,
  roadLights,
  roadTileCovered,
  siteLight,
  styleLamp,
  type NightPoint,
} from './nightPoints.ts';
import { settledRoadNight, streetColor } from './cityStyle.ts';
import { placeGroundSheets } from './night.ts';
import { duskFactor, effectiveDate, nightFactor, sunPose } from './sun.ts';
import { skyFor } from './lighting.ts';
import './cityStyle.test.ts';
import '../../components/map/basemap/groundCover.test.ts';
import './roadGrade.test.ts';

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(msg);
}

function near(actual: number, expected: number, tol: number, msg: string): void {
  if (Math.abs(actual - expected) > tol) {
    throw new Error(`${msg}: expected ${expected}, got ${actual}`);
  }
}

// A plane that rises 10 m over 100 m to the east is a 10% grade, aspect west.
{
  const cell = 100;
  const slope = slopePercentFromNeighbors(10, -10, 0, 0, cell);
  near(slope, 10, 0.05, 'east slope');
  const flat = slopePercentFromNeighbors(5, 5, 5, 5, cell);
  near(flat, 0, 1e-9, 'flat slope');
  const aspect = aspectDegrees(10, -10, 0, 0);
  near(aspect ?? -1, 270, 0.5, 'downhill west');
  const south = aspectDegrees(0, 0, 10, -10);
  near(south ?? -1, 180, 0.5, 'downhill south');
  assert(aspectDegrees(1, 1, 1, 1) === null, 'flat aspect');
}

{
  assert(slopeBand(0) === '0–2%', 'band 0');
  assert(slopeBand(1.99) === '0–2%', 'band just under 2');
  assert(slopeBand(2) === '2–5%', 'band 2');
  assert(slopeBand(5) === '5–10%', 'band 5');
  assert(slopeBand(10) === '10–15%', 'band 10');
  assert(slopeBand(15) === 'Over 15%', 'band 15');
  assert(slopeBand(40) === 'Over 15%', 'band steep');
}

// 100 → 110 → 108 → 130 over 100 m steps. Gain 32 m, loss 2 m, max grade 22%.
{
  const coords: [number, number][] = [[-105, 40], [-105, 40], [-105, 40], [-105, 40]];
  const samples = profileFromElevations(coords, [100, 110, 108, 130]).map((sample, i) => ({
    ...sample,
    distanceM: i * 100,
  }));
  const stats = profileStats(samples);
  near(stats.minM, 100, 1e-6, 'profile min');
  near(stats.maxM, 130, 1e-6, 'profile max');
  near(stats.gainM, 32, 1e-6, 'profile gain');
  near(stats.lossM, 2, 1e-6, 'profile loss');
  near(stats.maxGradePct, 22, 0.05, 'profile grade');
  near(stats.distanceM, 300, 1e-6, 'profile distance');
  assert(profileStats([]).distanceM === 0, 'empty profile');
}

// Two low cells and two high cells. Pad at the mean. Half the cells are under a 5% grade.
{
  const stats = areaStats(
    [
      { elevationM: 0, slopePct: 1 },
      { elevationM: 0, slopePct: 3 },
      { elevationM: 10, slopePct: 8 },
      { elevationM: 10, slopePct: 20 },
    ],
    100,
  );
  near(stats.meanM, 5, 1e-6, 'mean');
  near(stats.reliefM, 10, 1e-6, 'relief');
  near(stats.cutM3, 1000, 1e-6, 'cut');
  near(stats.fillM3, 1000, 1e-6, 'fill');
  near(stats.pctUnder5, 50, 1e-6, 'pad share');
  near(stats.maxSlopePct, 20, 1e-6, 'max slope');
  near(stats.meanSlopePct, 8, 1e-6, 'mean slope');
  assert(areaStats([], 100).cellCount === 0, 'empty area');
}

{
  const line = resampleLine([[0, 0], [0, 0.01]], 200);
  assert(line.length >= 3, 'resample keeps intermediate points');
  near(feetToMeters(100), 30.48, 0.01, 'feet to meters');
  const coarse = terrariumCellMeters(8, 40);
  const fine = terrariumCellMeters(15, 40);
  assert(fine < coarse, 'finer zoom is a smaller cell');
  assert(terrariumCellMeters(20, 40) === terrariumCellMeters(15, 40), 'tiles cap at zoom 15');
}

{
  assert(exaggerationForZoom(4, 1) === 1, 'regional zoom stays at true scale');
  assert(exaggerationForZoom(8, 1) === 1, 'zoom 8 stays at true scale');
  assert(exaggerationForZoom(12, 1) === 1, 'close zoom stays at true scale');
  assert(exaggerationForZoom(15.5, 1) === 1, 'a river view stays at true scale');
  assert(exaggerationForZoom(5, 3) === 3, 'the slider can reach 3× at every zoom');
  assert(exaggerationForZoom(14, 3) === 3, '3× does not grow when the camera comes in');
  assert(exaggerationForZoom(6, 5) === 3, 'a 5× slider request clamps to 3×');
  assert(exaggerationForZoom(8, 1) === exaggerationForZoom(14, 1), 'zoom does not ramp the mesh');
  assert(clampTerrainExaggeration(-18.43074485141805) === 0, 'the MapLibre guard turns a negative exaggeration into 0');
  assert(clampTerrainExaggeration(-0.001) === 0, 'a tiny negative exaggeration becomes 0');
  assert(clampTerrainExaggeration(0) === 0, 'zero stays a legal MapLibre value');
  assert(clampTerrainExaggeration(1) === 1, 'true scale passes through');
  assert(clampTerrainExaggeration(3) === 3, 'the top of the slider passes through');
  assert(clampTerrainExaggeration(Number.NaN) === 0, 'a non-finite exaggeration becomes 0');
  assert(clampTerrainExaggeration(Number.POSITIVE_INFINITY) === 0, 'infinity becomes 0');
  assert(clampMeshExaggeration(-3.1169821844218655) === 1, 'a negative mesh exaggeration becomes 1×, never a MapLibre error');
  assert(clampMeshExaggeration(0) === 1, 'the mesh does not use the hillshade floor');
  assert(clampMeshExaggeration(1) === 1 && clampMeshExaggeration(3) === 3, 'the slider ends pass through');
  assert(clampMeshExaggeration(9) === 3, 'the mesh cannot exceed 3×');
  assert(clampMeshExaggeration(Number.NaN) === 1, 'a non-finite mesh exaggeration resets to 1×');
  const saved = new Map<string, string>([
    ['tpl.relief', '2.6'],
    ['tpl.terrain.exaggeration', '2.6'],
    ['tpl.dock.collapsed', '1'],
  ]);
  const storage = {
    get length() { return saved.size; },
    key(index: number) { return [...saved.keys()][index] ?? null; },
    removeItem(key: string) { saved.delete(key); },
  };
  const next = forgetSavedRelief(storage, 'http://localhost/map?relief=2.6&exag=2.6&exaggeration=2.6&terrain=2.6&keep=1');
  assert(reliefOnLoad() === 1, 'a load starts at true scale');
  assert(!saved.has('tpl.relief') && !saved.has('tpl.terrain.exaggeration'), 'stored relief is cleared');
  assert(saved.has('tpl.dock.collapsed'), 'unrelated storage stays');
  assert(next === '/map?keep=1', 'relief URL params are stripped');
}

{
  const lines = contourGeoJSON([[0, 0], [20, 20]], [-105, 40], 50, 10);
  assert(lines.features.length > 0, 'a ramp produces contours');
}

{
  // 19:00 UTC on the June solstice is about solar noon at 105°W.
  const noon = sunPose(new Date('2026-06-21T19:00:00Z'), 39.74, -104.99);
  assert(noon.altitudeDeg > 60, 'Denver solar noon is high');
  assert(noon.azimuthDeg > 150 && noon.azimuthDeg < 210, 'noon sun is in the south');
  assert(noon.direction[2] < 0, 'daylight rays travel downward');
  assert(nightFactor(noon.altitudeDeg) === 0, 'noon is day');
  const night = sunPose(new Date('2026-06-21T08:00:00Z'), 39.74, -104.99);
  assert(night.altitudeDeg < 0, 'Denver at 02:00 MDT is night');
  assert(nightFactor(night.altitudeDeg) === 1, 'night factor saturates below the horizon');
  assert(duskFactor(2) > 0.5, 'dusk peaks near the horizon');
  const solar = effectiveDate('day', 0, 39.74, -104.99, new Date('2026-06-21T12:00:00Z'));
  const posed = sunPose(solar, 39.74, -104.99);
  assert(posed.altitudeDeg > 60, 'the day preset uses solar noon');
  const day = skyFor(62, 50);
  const dark = skyFor(-10, 50);
  const zenith = String(day['sky-color']);
  const horizon = String(day['horizon-color']);
  const nightSky = String(dark['sky-color']);
  assert(zenith.startsWith('#') && parseInt(zenith.slice(1, 3), 16) < 90, 'a high sun is blue, not white');
  assert(parseInt(horizon.slice(1, 3), 16) > parseInt(zenith.slice(1, 3), 16), 'the day horizon is lighter than the zenith');
  assert(parseInt(nightSky.slice(1, 3), 16) < 20, 'night sky stays near black');
  assert(Number(day['atmosphere-blend']) > Number(dark['atmosphere-blend']), 'day atmosphere is stronger than night');
}

{
  const floor = toneMapPixel(21, 21, 40);
  assert(floor[3] === 0 && floor[0] === 0, 'lifted navy floor is true black');
  const plains = toneMapPixel(28, 26, 36);
  assert(plains[3] === 0, 'rural plains stay black');
  const suburb = toneMapPixel(74, 63, 66);
  assert(suburb[3] > 0 && suburb[3] < 40, 'suburbs are a faint amber, not a fog');
  assert(suburb[0] > suburb[1] && suburb[1] > suburb[2], 'low light is dark amber');
  const core = toneMapPixel(253, 238, 214);
  const cap = Math.round(255 * MARBLE_OPACITY_CAP);
  assert(core[3] <= cap && core[3] > 50, 'cores stay under the opacity cap');
  assert(core[0] > 150 && core[2] < 90, 'a clipped core stays dark sodium, not white');
  assert(core[3] > suburb[3], 'cores are stronger than suburbs');
  const white = toneMapPixel(255, 255, 255);
  assert(white[3] <= cap, 'full white stays inside the opacity cap');
  assert(white[0] > 150 && white[2] < 100, 'full white is still amber');
  assert(viirsZoomFade(8) === 1 && viirsZoomFade(9) === 1, 'regional zoom keeps the drape');
  near(viirsZoomFade(9.5), 0.5, 1e-9, 'the drape is halfway out between 9 and 10');
  assert(viirsZoomFade(10) === 0 && viirsZoomFade(12) === 0 && viirsZoomFade(16) === 0, 'zoom 10 and closer drop the drape');
  assert(viirsLayerOpacity(8, 1, true) === 0.2, 'night regional layer stays a faint city hint');
  assert(viirsLayerOpacity(12, 1, true) === 0, 'layer is gone at zoom 12');
  assert(viirsLayerOpacity(8, 1, false) === 0, 'city lights can be switched off');
  assert(pointLightsOn(9, 1, true) === false, 'point lights wait until the drape is gone');
  assert(pointLightsOn(10, 1, true) === true, 'point lights start at zoom 10');
  assert(pointLightsOn(12, 0, true) === false, 'day has no point lights');
  const line: [number, number][] = [[-104.99, 39.74], [-104.97, 39.74]];
  const residential = roadLights('residential', line, 12, 39.74);
  const arterial = roadLights('motorway', line, 12, 39.74);
  assert(residential.length > 30, 'residential lamps sit every 30–40 m');
  assert(roadLights('minor', line, 12, 39.74).length === residential.length, 'OpenMapTiles minor roads use the residential spacing');
  assert(arterial.length > residential.length, 'arterials are spaced tighter than residential streets');
  const far = roadLights('motorway', line, 10, 39.74);
  assert(far.length > 0 && far.length < arterial.length, 'zoom 10 spaces the same road farther apart');
  assert(lodScale(12) === 1 && lodScale(10) === 3, 'meter spacing is full from zoom 11.5 and coarser at zoom 10');
  assert(radianceUnitFromLuma(20) === 0, 'the black floor has no radiance');
  assert(radianceUnitFromLuma(255) === 1, 'a clipped core is full radiance');
  assert(cityRadianceFromLuma(18) === 0, 'plains do not light a street grid');
  assert(cityRadianceFromLuma(70) > cityRadianceFromLuma(32), 'a suburb outranks the edge of town');
  assert(lampGain(0, 12) < lampGain(1, 12), 'a downtown core is brighter than dark country');
  assert(lampGain(0, 15) > lampGain(0, 12), 'street level does not stay dimmed by a dark pixel');
  assert(keepLamp(-90.4, 29.9, 0, 12, 9) === false, 'residential lamps drop out where Black Marble is dark');
  assert(keepLamp(-90.4, 29.9, 0.3, 12, 9) === true, 'a town keeps its residential grid');
  assert(keepLamp(-90.4, 29.9, 0, 15, 9) === true, 'street level keeps lamps without the drape');
  let darkArterial = 0;
  for (let i = 0; i < 80; i++) if (keepLamp(-105 + i * 0.01, 39.7, 0, 12, 0)) darkArterial += 1;
  assert(darkArterial > 2 && darkArterial < 20, 'a dark highway keeps only a thin string of lamps');
  const arterialLook = styleLamp(-104.99, 39.74, 'arterial', 1);
  const residentialLook = styleLamp(-104.99, 39.74, 'residential', 1);
  assert(arterialLook.haloPx > arterialLook.corePx * 4, 'each lamp is a soft pool, not a hard dot');
  assert(arterialLook.core[3] > residentialLook.core[3], 'residential lamps are dimmer than arterials');
  assert(arterialLook.core[0] > 220 && arterialLook.core[2] > 160 && arterialLook.core[2] < arterialLook.core[0], 'lamps are pale warm white, not line orange');
  for (let i = 0; i < 60; i++) {
    const lng = -105 + i * 0.004;
    const look = styleLamp(lng, 39.74, i % 2 ? 'arterial' : 'residential', 1);
    assert(look.core[2] > 160, 'no lamp falls back to sodium orange');
  }
  const same = pointsAlongLine(line, 65);
  const again = pointsAlongLine(line, 65);
  assert(same.length === again.length && same[0][0] === again[0][0], 'lamp positions do not reshuffle');
  const crowded: NightPoint[] = [];
  for (let i = 0; i < 300; i++) {
    crowded.push({
      lng: -90.48 + i * 0.00001,
      lat: 29.99,
      core: [255, 200, 100, 200],
      halo: [255, 140, 40, 40],
      corePx: 1,
      haloPx: 3,
      priority: i < 20 ? 0 : 9,
      minZoom: 10,
    });
  }
  const kept = capByTile(crowded, 240);
  assert(kept.length === 240, 'a tile keeps a capped lamp count');
  assert(kept.filter((point) => point.priority === 0).length === 20, 'brighter roads win the tile budget');
  near(nightVeilOpacity(0), 0, 1e-9, 'day has no veil');
  near(nightVeilOpacity(1), 0.72, 1e-9, 'night veil darkens the basemap');
  const lit = emissiveLineColor('#E23B3B', 1);
  const day = parseInt('E23B3B', 16);
  const nightHex = parseInt(lit.slice(1), 16);
  assert((nightHex >> 16) > (day >> 16), 'night lines shift toward a lighter red');
  const width = 16;
  const height = 16;
  const raw = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < raw.length; i += 4) {
    raw[i] = 21;
    raw[i + 1] = 21;
    raw[i + 2] = 40;
    raw[i + 3] = 255;
  }
  for (let y = 4; y < 12; y++) {
    for (let x = 4; x < 12; x++) {
      const i = (y * width + x) * 4;
      raw[i] = 255;
      raw[i + 1] = 250;
      raw[i + 2] = 240;
    }
  }
  const rendered = renderMarblePixels(raw, width, height);
  const at = (x: number, y: number) => rendered[(y * width + x) * 4 + 3];
  assert(at(0, 0) === 0, 'blur does not light empty land');
  assert(at(8, 8) > 70, 'a city core stays bright inside the blur');
  assert(at(3, 8) > 0 && at(3, 8) < at(8, 8), 'blur feathers the cell edge');
  const reach = lampReach(12, 52, 39.74, 40_000);
  assert(reach.outerM > reach.fullM && reach.fullM > 20_000, 'a pitched city view keeps the grid well past 8 km');
  assert(distanceOpacity(11_000, reach.fullM, reach.outerM) > 0.7, 'a suburb inside the grid stays bright');
  assert(distanceOpacity(reach.outerM, reach.fullM, reach.outerM) === 0, 'lamps reach zero at the outer range');
  assert(distanceOpacity(reach.fullM + (reach.outerM - reach.fullM) * 0.5, reach.fullM, reach.outerM) < 0.5, 'the last ring feathers instead of clipping');
  const farBand = reach.fullM + (reach.outerM - reach.fullM) * 0.15;
  assert(distanceOpacity(farBand, reach.fullM, reach.outerM) > 0.55, 'the far band stays lit instead of dropping out');
  assert(marbleBeyondLamps(11_000, reach.fullM, reach.outerM) === 0, 'marble stays out of the street grid');
  assert(marbleBeyondLamps(reach.outerM + 1_000, reach.fullM, reach.outerM) === 1, 'marble is in beyond the lamps');
  const block = new Set<string>();
  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) block.add(`12/${860 + dx}/${1580 + dy}`);
  }
  const n = 2 ** 12;
  const latOf = (y: number) => Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + 0.5) / n))) * 180 / Math.PI;
  const lngOf = (x: number) => ((x + 0.5) / n) * 360 - 180;
  assert(horizonSeam(lngOf(860), latOf(1580), block) === 0, 'the middle of a loaded block does not feather');
  assert(roadTileCovered(lngOf(860), latOf(1580), block), 'a loaded tile counts as covered');
  assert(horizonSeam(lngOf(863), latOf(1580), block) > 0.5, 'the next tile past the block is horizon');
  assert(!roadTileCovered(lngOf(863), latOf(1580), block), 'an unloaded tile is not covered');
  const edgeLng = ((861 + 0.96) / n) * 360 - 180;
  assert(horizonSeam(edgeLng, latOf(1580), block) > 0.3, 'the outer loaded tile feathers toward the hole');
  const ranged = roadLights('motorway', line, 12, 39.74, () => 0.5, undefined, {
    lng: -104.99, lat: 39.74, nearM: 200, fullM: 350, outerM: 700,
  });
  assert(ranged.length > 0 && ranged.length < arterial.length, 'lamps stop past the outer range');
  assert(ranged[ranged.length - 1].core[3] < arterial[0].core[3], 'distance dims the outer lamps');
  assert(midZoomDim(13.4) >= 0.75 && midZoomDim(15.2) === 1, 'z13 keeps most of the lamp and z15 is full');
  assert(lampPoolScale(15.2) > lampPoolScale(13.4) && lampPoolScale(13.4) > 1, 'closer zoom widens the pool instead of culling it');
  const close = roadLights('residential', line, 15.2, 39.74, () => 0.6);
  const mid = roadLights('residential', line, 13.4, 39.74, () => 0.6);
  assert(close.length >= mid.length && mid.length > 0, 'zooming from z13 to z15 does not drop lamps');
  assert(styleLamp(-104.99, 39.74, 'arterial', 1).haloPx * lampPoolScale(15.2) >= 8, 'a z15 pool covers enough ground to read');
  assert(lampRadiusCap(13.4) <= 9 && lampRadiusCap(13.4) >= 6, 'z13 lamps stay a small pool');
  assert(capLampRadius(13.4, 40) === lampRadiusCap(13.4), 'a 40 px halo is cut down to the cap');
  const capped = roadLights('residential', line, 13.4, 39.74, () => 0.6);
  assert(capped.length > 0 && capped.every((point) => point.haloPx <= lampRadiusCap(13.4) + 0.01), 'street halos respect the pixel cap');
  const yard = siteLight('substation', -105.11, 40.16, 13.4, () => 0.9);
  assert(yard != null && yard.haloPx <= lampRadiusCap(13.4) + 0.01, 'a facility light is not a block-sized disc');
  const nearField = { lng: -104.98, lat: 39.74, nearM: 2000, fullM: 8000, outerM: 14000 };
  const farField = { lng: -105.08, lat: 39.74, nearM: 2000, fullM: 8000, outerM: 14000 };
  const beside = roadLights('residential', line, 13.4, 39.74, () => 0.9, undefined, nearField);
  const distant = roadLights('residential', line, 13.4, 39.74, () => 0.9, undefined, farField);
  assert(beside.some((point) => point.haloPx > 6), 'a lamp next to the camera keeps a small pool');
  assert(distant.length > 0 && distant.every((point) => point.haloPx <= 4), 'lamps a few kilometers out stay pinpoints');
  assert(lampSpriteRadius(13.4, 500, 40) === lampRadiusCap(13.4), 'a near halo still hits the zoom cap');
  assert(lampRadiusCap(14.6) <= 4.5 && lampRadiusCap(15.2) <= 4.5, 'street zoom shrinks the pool so it does not paint the asphalt');
  assert(streetColor('primary', settledRoadNight(0, true)) === streetColor('primary', 1), 'night color survives a day-factor follow-up');
  const covered = [
    'highway_minor',
    'deck-layer-group-before:highway_name_other',
    'tpl-night-veil',
    'tpl-hillshade',
    'highway_name_other',
  ];
  const seated = placeGroundSheets(covered);
  const deckAt = seated.findIndex((id) => id.startsWith('deck-layer-group'));
  assert(seated.indexOf('tpl-night-veil') < deckAt && seated.indexOf('tpl-hillshade') < deckAt, 'the veil and hillshade stay under the ribbons');
}

console.log('terrain analysis tests passed');
