import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isCameraMoving, setCameraMoving, subscribeCameraMotion } from './cameraMotion.ts';

test('camera motion notifies once per edge', () => {
  setCameraMoving(false);
  let calls = 0;
  const stop = subscribeCameraMotion(() => {
    calls += 1;
  });
  setCameraMoving(true);
  setCameraMoving(true);
  assert.equal(isCameraMoving(), true);
  assert.equal(calls, 1);
  setCameraMoving(false);
  assert.equal(isCameraMoving(), false);
  assert.equal(calls, 2);
  stop();
  setCameraMoving(true);
  assert.equal(calls, 2);
  setCameraMoving(false);
});
