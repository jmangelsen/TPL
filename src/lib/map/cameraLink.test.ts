import assert from 'node:assert/strict';
import test from 'node:test';
import { clashDeepLink, formatCam, parseCameraLocation } from './cameraLink';

test('cam query is lon,lat,zoom,pitch,bearing', () => {
  const view = parseCameraLocation('http://localhost:3000/map?cam=-104.578,38.2094,16.15,52,18');
  assert.deepEqual(view, { lon: -104.578, lat: 38.2094, zoom: 16.15, pitch: 52, bearing: 18 });
  assert.equal(formatCam(view!), '-104.578,38.2094,16.15,52,18');
});

test('parish camera round-trips', () => {
  const view = parseCameraLocation('http://localhost:3000/map?cam=-95.6347,29.478,15.6,52,24');
  assert.equal(formatCam(view!), '-95.6347,29.478,15.6,52,24');
});

test('hash map is zoom/lat/lon/bearing/pitch and the query wins', () => {
  const hash = parseCameraLocation('http://localhost:3000/map#map=16.15/38.2094/-104.578/18/52');
  assert.equal(hash?.lon, -104.578);
  assert.equal(hash?.lat, 38.2094);
  assert.equal(hash?.zoom, 16.15);
  assert.equal(hash?.bearing, 18);
  assert.equal(hash?.pitch, 52);
  const both = parseCameraLocation('http://localhost:3000/map?cam=-95.6347,29.478,15.6,52,24#map=16.15/38.2094/-104.578/18/52');
  assert.equal(both?.lon, -95.6347);
  assert.equal(parseCameraLocation('http://localhost:3000/map?cam=nope'), null);
});

test('clash links open a realistic camera', () => {
  assert.equal(clashDeepLink(-104.578, 38.2094), '/map?cam=-104.578,38.2094,16,52,18&grid=realistic');
});
