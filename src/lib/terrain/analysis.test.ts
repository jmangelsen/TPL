import {
  areaStats,
  aspectDegrees,
  feetToMeters,
  profileFromElevations,
  profileStats,
  resampleLine,
  slopeBand,
  exaggerationForZoom,
  slopePercentFromNeighbors,
  terrariumCellMeters,
} from './analysis.ts';
import { contourGeoJSON } from './contours.ts';
import { duskFactor, effectiveDate, nightFactor, sunPose } from './sun.ts';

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
  near(exaggerationForZoom(4, 1.5), 4, 0.02, 'regional exaggeration');
  near(exaggerationForZoom(5, 1.5), 4, 0.02, 'zoom 5');
  near(exaggerationForZoom(8, 1.5), 3, 0.02, 'zoom 8');
  near(exaggerationForZoom(12, 1.5), 1.5, 0.02, 'close zoom');
  near(exaggerationForZoom(14, 1.5), 1.5, 0.02, 'closer than 12');
  const mid = exaggerationForZoom(6.5, 1.5);
  assert(mid < 4 && mid > 3, 'eases between zoom 5 and 8');
  near(exaggerationForZoom(12, 3), 3, 0.02, 'slider scales the close-in value');
  assert(exaggerationForZoom(5, 5) <= 5, 'exaggeration stays inside the slider cap');
  assert(exaggerationForZoom(8, 1) > 1, 'a 1× close-in slider still lifts a regional view');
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
}

console.log('terrain analysis tests passed');
