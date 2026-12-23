import { terrariumDecode, terrariumEncode } from '../seating.ts';
import { patchTerrariumRgba, tileLngLat, type TerrainCorridor } from './gradeDem.ts';
import {
  HIGHWAY_MAX_GRADE,
  ROAD_CLEAR_M,
  STREET_MAX_GRADE,
  groundMeters,
  maxDrawnGrade,
  maxGradeForClass,
  raiseProfileToTerrain,
  ribbonQuads,
  bridgeDeck,
  coveredRoadRuns,
  densifyProfile,
  overlapEnds,
  smoothRoadProfile,
} from './roadGrade.ts';
import { setRoadEdgeSeats, snapRoadEdge } from './roadSeat.ts';

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(msg);
}

function near(actual: number, expected: number, tol: number, msg: string): void {
  if (Math.abs(actual - expected) > tol) throw new Error(`${msg}: expected ${expected}, got ${actual}`);
}

function eastLine(lng: number, lat: number, count: number, stepM: number): [number, number][] {
  const mPerDeg = 111320 * Math.cos((lat * Math.PI) / 180);
  const step = stepM / mPerDeg;
  const line: [number, number][] = [];
  for (let i = 0; i < count; i++) line.push([lng + i * step, lat]);
  return line;
}

{
  assert(maxGradeForClass('motorway') === HIGHWAY_MAX_GRADE, 'highways are the tighter grade');
  assert(maxGradeForClass('primary') === HIGHWAY_MAX_GRADE, 'primary arterials share the highway grade');
  assert(maxGradeForClass('residential') === STREET_MAX_GRADE, 'a residential street can be a bit steeper');
  const deck = bridgeDeck([
    { lng: 0, lat: 0, z: 100 },
    { lng: 0.001, lat: 0, z: 40 },
    { lng: 0.002, lat: 0, z: 110 },
  ]);
  near(deck[0].z, 100.5, 1e-6, 'the low abutment is the start of the chord, not the higher end');
  near(deck[1].z, 105.5, 1e-6, 'the sagging middle is lifted onto the chord');
  near(deck[2].z, 110.5, 1e-6, 'the far abutment keeps its grade plus clearance');
  assert(deck[1].z < 110.5, 'the deck does not float at the higher abutment');
  const seam = overlapEnds([[-105.1, 40.15], [-105.09, 40.15]], 1.6);
  const grown = groundMeters(seam[0][0], seam[0][1], seam[1][0], seam[1][1]);
  const original = groundMeters(-105.1, 40.15, -105.09, 40.15);
  near(grown, original + 3.2, 0.4, 'each end overlaps the next tile by the seam length');
  assert(Math.abs(seam[0][1] - 40.15) < 1e-6 && seam[0][0] < -105.1, 'the overlap stays on the end tangent');

  const lat = 39.75;
  const line = eastLine(-105.21, lat, 21, 15);
  const mPerDeg = 111320 * Math.cos((lat * Math.PI) / 180);
  const mid = line[10][0];
  const spike = (lng: number): number => (Math.abs((lng - mid) * mPerDeg) <= 30 ? 1680 : 1600);
  const street = smoothRoadProfile(line, spike, STREET_MAX_GRADE, 15);
  assert(street != null && street.length >= 8, 'a spiked centerline still produces a profile');
  if (!street) throw new Error('missing street profile');
  const drawn = maxDrawnGrade(street, 5);
  assert(drawn <= STREET_MAX_GRADE * 5 + 1e-6, `5× relief stays inside the street grade, got ${drawn}`);
  assert(drawn > 0.08 * 5, 'the clamp keeps a grade-limited tent instead of a vertical wall');

  const highway = smoothRoadProfile(line, spike, HIGHWAY_MAX_GRADE, 15);
  assert(highway != null, 'a highway profile exists');
  if (!highway) throw new Error('missing highway profile');
  const highwayDrawn = maxDrawnGrade(highway, 5);
  assert(highwayDrawn <= HIGHWAY_MAX_GRADE * 5 + 1e-6, `5× relief stays inside the highway grade, got ${highwayDrawn}`);

  const ramp = smoothRoadProfile(line, (lng) => 1600 + (lng - line[0][0]) * mPerDeg * 0.06, STREET_MAX_GRADE, 15);
  assert(ramp != null, 'a gentle ramp produces a profile');
  if (!ramp) throw new Error('missing ramp');
  const rampGrade = maxDrawnGrade(ramp, 1);
  near(rampGrade, 0.06, 0.02, 'a 6% foothill grade is kept');
  assert(maxDrawnGrade(ramp, 5) <= STREET_MAX_GRADE * 5 + 1e-6, 'the same ramp at 5× stays inside the drawn limit');

  const forward = smoothRoadProfile(line, spike, STREET_MAX_GRADE, 15);
  const backward = smoothRoadProfile([...line].reverse(), spike, STREET_MAX_GRADE, 15);
  assert(forward != null && backward != null, 'both directions grade');
  if (!forward || !backward) throw new Error('missing directional profile');
  near(forward[0].z, backward[backward.length - 1].z, 0.05, 'reversing the line does not move the start');
}

{
  const lat = 39.75;
  const mPerDeg = 111320 * Math.cos((lat * Math.PI) / 180);
  const edgeLng = -105.21 + 4 / mPerDeg;
  setRoadEdgeSeats([{ lng: edgeLng, lat, z: 8123, side: 1 }]);
  const snapped = snapRoadEdge(-105.21, lat, 18);
  assert(snapped != null, 'a centerline lamp finds the road edge');
  if (!snapped) throw new Error('missing snap');
  near(snapped.lng, edgeLng, 1e-8, 'the lamp moves onto the asphalt edge');
  assert(snapped.z === 8123, 'the lamp uses the road surface, not the raw DEM');
  assert(snapRoadEdge(-105.21, lat + 0.01, 18) == null, 'a lamp far from a road stays put');
  setRoadEdgeSeats([]);
}

{
  const size = 64;
  const zoom = 16;
  const x = 12640;
  const y = 24320;
  const rgba = new Uint8Array(size * size * 4);
  const base = terrariumEncode(1600);
  for (let i = 0; i < rgba.length; i += 4) {
    rgba[i] = base[0];
    rgba[i + 1] = base[1];
    rgba[i + 2] = base[2];
    rgba[i + 3] = 255;
  }
  const samples: TerrainCorridor['samples'] = [];
  for (const px of [8, 20, 32, 44, 56]) {
    const [lng, lat] = tileLngLat(zoom, x, y, px, 32, size);
    samples.push({ lng, lat, z: 1600 });
  }
  const spike = terrariumEncode(1900);
  const paint = (px: number, py: number, rgb: [number, number, number]) => {
    const o = (py * size + px) * 4;
    rgba[o] = rgb[0];
    rgba[o + 1] = rgb[1];
    rgba[o + 2] = rgb[2];
    rgba[o + 3] = 255;
  };
  paint(32, 32, spike);
  paint(20, 32, [0, 0, 0]);
  paint(32, 34, spike);
  paint(2, 2, spike);
  const corridor: TerrainCorridor = { id: 'test', samples, halfWidthM: 10 };
  const changed = patchTerrariumRgba(rgba, size, zoom, x, y, [], [corridor]);
  assert(changed > 0, 'the corridor rewrites the spike');
  const at = (px: number, py: number) => {
    const o = (py * size + px) * 4;
    return terrariumDecode(rgba[o], rgba[o + 1], rgba[o + 2]);
  };
  near(at(32, 32), 1600, 2, 'a spike on the road is flattened to the grade');
  near(at(20, 32), 1600, 2, 'nodata on the road is filled to the grade');
  near(at(32, 34), 1600, 2, 'an isolated spike beside the road is removed');
  near(at(2, 2), 1900, 0.1, 'a spike far from the road is left alone');
}

{
  const size = 128;
  const zoom = 15;
  const x = 6807;
  const y = 12435;
  const rgba = new Uint8Array(size * size * 4);
  const low = terrariumEncode(1700);
  const high = terrariumEncode(1710);
  for (let py = 0; py < size; py++) {
    const rgb = py >= 72 ? high : low;
    for (let px = 0; px < size; px++) {
      const o = (py * size + px) * 4;
      rgba[o] = rgb[0];
      rgba[o + 1] = rgb[1];
      rgba[o + 2] = rgb[2];
      rgba[o + 3] = 255;
    }
  }
  const samples: TerrainCorridor['samples'] = [];
  for (const px of [16, 48, 80, 112]) {
    const [lng, lat] = tileLngLat(zoom, x, y, px, 64, size);
    samples.push({ lng, lat, z: 1700 });
  }
  patchTerrariumRgba(rgba, size, zoom, x, y, [], [{ id: 'bench', samples, halfWidthM: 6 }]);
  const at = (px: number, py: number) => {
    const o = (py * size + px) * 4;
    return terrariumDecode(rgba[o], rgba[o + 1], rgba[o + 2]);
  };
  near(at(64, 64), 1700, 1, 'the road bed stays on the graded centerline');
  let worst = 0;
  for (let py = 64; py < 110; py++) {
    const [lng0, lat0] = tileLngLat(zoom, x, y, 64, py, size);
    const [lng1, lat1] = tileLngLat(zoom, x, y, 64, py + 1, size);
    const run = groundMeters(lng0, lat0, lng1, lat1);
    if (run < 0.25) continue;
    const grade = Math.abs(at(64, py + 1) - at(64, py)) / run;
    if (grade > worst) worst = grade;
  }
  assert(worst <= STREET_MAX_GRADE + 0.03, `the shoulder beside a road stays within the street grade, got ${worst}`);
  assert(worst * 5 <= STREET_MAX_GRADE * 5 + 0.15, '5× relief does not turn the shoulder into a wall');
}

{
  const lat = 39.75;
  const mPerDeg = 111320 * Math.cos((lat * Math.PI) / 180);
  const half = 4;
  const line: { lng: number; lat: number; z: number }[] = [];
  for (let i = 0; i < 8; i++) line.push({ lng: -105.21 + (i < 4 ? i : 4) * 15 / mPerDeg, lat: lat + (i < 4 ? 0 : (i - 4) * 15 / 110540), z: 1600 });
  const quads = ribbonQuads(line, half, 5);
  assert(quads.length === line.length - 1, 'each segment is its own quad');
  const distToCenter = (lng: number, y: number) => {
    let best = Infinity;
    for (let i = 1; i < line.length; i++) {
      const ax = (line[i - 1].lng - lng) * mPerDeg;
      const ay = (line[i - 1].lat - y) * 110540;
      const bx = (line[i].lng - lng) * mPerDeg;
      const by = (line[i].lat - y) * 110540;
      const vx = bx - ax;
      const vy = by - ay;
      const len2 = vx * vx + vy * vy;
      const t = len2 > 1e-6 ? Math.max(0, Math.min(1, -(ax * vx + ay * vy) / len2)) : 0;
      best = Math.min(best, Math.hypot(ax + t * vx, ay + t * vy));
    }
    return best;
  };
  for (const quad of quads) {
    for (const [lng, y] of quad) {
      const best = distToCenter(lng, y);
      assert(best < half * 1.75, `a corner quad stays near the centerline, got ${best.toFixed(1)} m`);
    }
    const z0 = quad[0][2];
    assert(Math.abs(z0 - (1600 * 5 + 0.3)) < 0.01, 'quad height is true elevation times relief');
  }
  const flat = ribbonQuads(line, half, 1);
  const wide = ribbonQuads(line, half, 5);
  const span = (quadsIn: [number, number, number][][]) => {
    const q = quadsIn[0];
    return groundMeters(q[0][0], q[0][1], q[3][0], q[3][1]);
  };
  near(span(flat), half * 2, 0.4, 'a quad is the meter width');
  near(span(wide), span(flat), 0.05, 'relief does not change the meter width');
}

{
  const line = eastLine(-105.05, 40.55, 12, 20);
  const hole = (lng: number): number | null => (lng > line[4][0] && lng < line[7][0] ? null : 1520);
  const runs = coveredRoadRuns(line, hole, 20);
  assert(runs.length === 2, 'a DEM hole splits the road instead of dropping it');
  const across = runs.some((run) => run[0].lng < line[4][0] && run[run.length - 1].lng > line[7][0]);
  assert(!across, 'the hole is not bridged');
}

{
  const line = eastLine(-105.11, 40.152, 4, 12).map((point, index) => ({ lng: point[0], lat: point[1], z: 1510 + index }));
  const dense = densifyProfile(line, 4);
  assert(dense.length > line.length, 'a 12 m segment is split before the ribbon is built');
  const raised = raiseProfileToTerrain(dense, () => 1516, 6);
  assert(raised.every((sample) => sample.z >= 1516 + ROAD_CLEAR_M - 0.001), 'the ribbon rises above terrain that sits over the grade line');
  const held = raiseProfileToTerrain(dense, () => 1500, 6);
  assert(held.every((sample, index) => Math.abs(sample.z - dense[index].z) < 0.001), 'terrain below the grade line does not pull the road down');
}

console.log('road grade tests passed');
