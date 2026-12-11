import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  catenaryDrop,
  catenaryParameter,
  sagMeters,
  spanElevations,
} from './catenary';

test('catenary parameter reproduces the sag equation', () => {
  const span = 400;
  const sag = 10;
  const a = catenaryParameter(span, sag);
  const back = a * (Math.cosh(span / (2 * a)) - 1);
  assert.ok(Math.abs(back - sag) < 1e-3, `got ${back}`);
});

test('drop is zero at the attachments and equals sag at midspan', () => {
  const span = 360;
  const sag = 9;
  assert.ok(Math.abs(catenaryDrop(span, sag, 0)) < 1e-6);
  assert.ok(Math.abs(catenaryDrop(span, sag, 1)) < 1e-6);
  assert.ok(Math.abs(catenaryDrop(span, sag, 0.5) - sag) < 1e-4);
});

test('drop is symmetric and increases toward midspan', () => {
  const span = 500;
  const sag = 14;
  const quarter = catenaryDrop(span, sag, 0.25);
  const threeQuarter = catenaryDrop(span, sag, 0.75);
  assert.ok(Math.abs(quarter - threeQuarter) < 1e-6);
  assert.ok(quarter > catenaryDrop(span, sag, 0.1));
  assert.ok(quarter < sag);
});

test('longer spans sag more, and sag stays under 12 percent of the span', () => {
  const short = sagMeters(200, 500);
  const long = sagMeters(800, 500);
  assert.ok(long > short);
  assert.ok(long <= 800 * 0.12 + 1e-9);
  assert.ok(sagMeters(30, 69) >= 0.35);
});

test('500 kV sags more than 69 kV on the same span', () => {
  assert.ok(sagMeters(400, 500) > sagMeters(400, 69));
  assert.ok(sagMeters(400, 69) > sagMeters(400, 12));
});

test('equal attachments: ends stay put and the middle hangs by the sag', () => {
  const samples = [0, 0.25, 0.5, 0.75, 1].map((t) => ({ t, ground: 1000 }));
  const z = spanElevations({ samples, h1: 40, h2: 40, spanM: 400, sagM: 10, clearanceM: 7 });
  assert.ok(Math.abs(z[0] - 1040) < 1e-6);
  assert.ok(Math.abs(z[4] - 1040) < 1e-6);
  assert.ok(Math.abs(z[2] - 1030) < 1e-3);
});

test('unequal attachments follow the chord minus the sag', () => {
  const samples = [0, 0.5, 1].map((t) => ({ t, ground: 500 }));
  const z = spanElevations({ samples, h1: 60, h2: 30, spanM: 300, sagM: 8, clearanceM: 6 });
  assert.ok(Math.abs(z[0] - 560) < 1e-6);
  assert.ok(Math.abs(z[2] - 530) < 1e-6);
  const chordMid = 500 + (60 + 30) / 2;
  assert.ok(z[1] < chordMid);
  assert.ok(Math.abs(chordMid - z[1] - 8) < 1e-3);
});

test('a ridge between the towers does not pull the catenary off the endpoint chord', () => {
  const samples = [
    { t: 0, ground: 1000 },
    { t: 0.25, ground: 1025 },
    { t: 0.5, ground: 1040 },
    { t: 0.75, ground: 1010 },
    { t: 1, ground: 1000 },
  ];
  const z = spanElevations({ samples, h1: 40, h2: 40, spanM: 400, sagM: 10, clearanceM: 7 });
  assert.ok(Math.abs(z[0] - 1040) < 1e-6);
  assert.ok(Math.abs(z[2] - 1030) < 1e-3, `midspan climbed the ridge to ${z[2]}`);
  assert.ok(z[2] < 1040, 'the wire does not follow the ridge crest');
});

test('degenerate sag leaves the chord', () => {
  assert.equal(catenaryDrop(100, 0, 0.5), 0);
  assert.equal(catenaryParameter(0, 5), Infinity);
});
