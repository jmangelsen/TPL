import assert from 'node:assert/strict';
import { test } from 'node:test';
import { simplifyFootprint } from './footprint.ts';

const LAT = 40.1672;
const LNG = -105.1015;

function at(east: number, north: number): [number, number] {
  return [
    LNG + east / (111320 * Math.cos((LAT * Math.PI) / 180)),
    LAT + north / 110540,
  ];
}

function areaM2(ring: [number, number][]): number {
  const origin = ring[0];
  const cos = Math.cos((origin[1] * Math.PI) / 180);
  let sum = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const ax = (a[0] - origin[0]) * 111320 * cos;
    const ay = (a[1] - origin[1]) * 110540;
    const bx = (b[0] - origin[0]) * 111320 * cos;
    const by = (b[1] - origin[1]) * 110540;
    sum += ax * by - bx * ay;
  }
  return Math.abs(sum) / 2;
}

function rectangle(width: number, height: number, perEdge: number): [number, number][] {
  const edge = (from: [number, number], to: [number, number]) => {
    const pts: [number, number][] = [];
    for (let i = 0; i < perEdge; i++) {
      const t = i / perEdge;
      pts.push(at(from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t));
    }
    return pts;
  };
  return [
    ...edge([0, 0], [width, 0]),
    ...edge([width, 0], [width, height]),
    ...edge([width, height], [0, height]),
    ...edge([0, height], [0, 0]),
  ];
}

test('a far footprint keeps its corners instead of collapsing to a sliver', () => {
  const ring = rectangle(30, 18, 8);
  const out = simplifyFootprint(ring, 8);
  assert.ok(out);
  assert.ok(out.length >= 4 && out.length <= 8);
  const area = areaM2(out);
  assert.ok(area > 30 * 18 * 0.9 && area < 30 * 18 * 1.1, `area ${area}`);
});

test('an L-shaped footprint keeps both wings', () => {
  const ring = [
    at(0, 0), at(30, 0), at(30, 12), at(12, 12), at(12, 30), at(0, 30),
  ];
  const out = simplifyFootprint(ring, 12);
  assert.ok(out);
  const area = areaM2(out);
  const expected = 30 * 12 + 12 * 18;
  assert.ok(area > expected * 0.85 && area < expected * 1.1, `area ${area}`);
});

test('a degenerate sliver is not drawn', () => {
  const sliver = [at(0, 0), at(80, 0.15), at(160, 0), at(80, -0.1)];
  assert.equal(simplifyFootprint(sliver, 8), null);
  const line = [at(0, 0), at(40, 0.05), at(80, 0)];
  assert.equal(simplifyFootprint(line, 6), null);
});
