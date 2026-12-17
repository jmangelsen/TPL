import assert from 'node:assert/strict';
import test from 'node:test';
import { bindContextMenu, contextGesture, menuTargets } from './contextMenu.ts';

test('a still right-click opens the menu and a drag keeps the orbit', () => {
  assert.equal(contextGesture(2, 'mouse', 80), 'menu');
  assert.equal(contextGesture(24, 'mouse', 200), 'orbit');
});

test('a phone long-press opens the menu and a short tap does not', () => {
  assert.equal(contextGesture(3, 'touch', 560), 'menu');
  assert.equal(contextGesture(3, 'touch', 200), 'ignore');
  assert.equal(contextGesture(20, 'touch', 800), 'ignore');
});

test('the menu binds when the map arrives late', () => {
  const canvas = new EventTarget();
  const container = new EventTarget();
  const map = {
    getCanvas: () => canvas,
    getContainer: () => container,
  };
  assert.deepEqual(menuTargets(false, map), []);
  assert.deepEqual(menuTargets(true, null), []);
  assert.equal(bindContextMenu(null, () => {}), null);
  const targets = menuTargets(true, map);
  assert.equal(targets[0], canvas);
  assert.equal(targets[1], container);
  const pointer = (type: string, fields: Record<string, unknown>) => {
    const event = new Event(type, { bubbles: true });
    Object.assign(event, fields, { preventDefault() {} });
    return event;
  };
  let opened: { x: number; y: number } | null = null;
  const stop = bindContextMenu(canvas, (point) => { opened = point; });
  assert.ok(stop);
  canvas.dispatchEvent(pointer('contextmenu', { clientX: 18, clientY: 42 }));
  assert.deepEqual(opened, { x: 18, y: 42 });
  const drag = new EventTarget();
  let dragged: { x: number; y: number } | null = null;
  const stopDrag = bindContextMenu(drag, (point) => { dragged = point; });
  drag.dispatchEvent(pointer('pointerdown', { clientX: 4, clientY: 4, button: 2, pointerType: 'mouse' }));
  drag.dispatchEvent(pointer('pointermove', { clientX: 40, clientY: 8, pointerType: 'mouse' }));
  drag.dispatchEvent(pointer('contextmenu', { clientX: 40, clientY: 8 }));
  assert.equal(dragged, null);
  stop?.();
  stopDrag?.();
});
