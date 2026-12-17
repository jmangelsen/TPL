import assert from 'node:assert/strict';
import test from 'node:test';
import { contextGesture } from './contextMenu.ts';

test('a still right-click opens the menu and a drag keeps the orbit', () => {
  assert.equal(contextGesture(2, 'mouse', 80), 'menu');
  assert.equal(contextGesture(24, 'mouse', 200), 'orbit');
});

test('a phone long-press opens the menu and a short tap does not', () => {
  assert.equal(contextGesture(3, 'touch', 560), 'menu');
  assert.equal(contextGesture(3, 'touch', 200), 'ignore');
  assert.equal(contextGesture(20, 'touch', 800), 'ignore');
});
