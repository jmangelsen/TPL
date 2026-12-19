import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectClickAllowed } from './inspectGesture.ts';

test('only a primary click inspects', () => {
  assert.equal(inspectClickAllowed({ button: 0 }), true);
  assert.equal(inspectClickAllowed({ button: 2 }), false);
  assert.equal(inspectClickAllowed({ button: 0, ctrlKey: true }), false);
  assert.equal(inspectClickAllowed({ button: 0, metaKey: true }), false);
  assert.equal(inspectClickAllowed({ button: 0, altKey: true }), false);
});

test('a click in the same gesture as the context menu does not inspect', () => {
  assert.equal(inspectClickAllowed({ button: 0, contextMenuAt: 1000, now: 1200 }), false);
  assert.equal(inspectClickAllowed({ button: 0, contextMenuAt: 1000, now: 2000 }), true);
  assert.equal(inspectClickAllowed({ button: 0, contextMenuAt: 0, now: 100 }), true);
});
