import assert from 'node:assert/strict';
import test from 'node:test';
import { bindContextMenu, contextGesture, menuOrigin, menuTargets } from './contextMenu.ts';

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
  assert.equal(targets.length, 1);
  assert.equal(targets[0], canvas);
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

test('hover without a right-button press does not turn the next click into an orbit', () => {
  const canvas = new EventTarget();
  const pointer = (type: string, fields: Record<string, unknown>) => {
    const event = new Event(type, { bubbles: true });
    Object.assign(event, fields, { preventDefault() {} });
    return event;
  };
  let opened: { x: number; y: number } | null = null;
  const stop = bindContextMenu(canvas, (point) => { opened = point; });
  canvas.dispatchEvent(pointer('pointermove', { clientX: 80, clientY: 90, pointerType: 'mouse' }));
  canvas.dispatchEvent(pointer('contextmenu', { clientX: 18, clientY: 42 }));
  assert.deepEqual(opened, { x: 18, y: 42 });
  stop?.();
});

test('a short viewport keeps the menu top on screen', () => {
  const place = menuOrigin({ x: 40, y: 300 }, { width: 390, height: 360 });
  assert.ok(place.top >= 0);
  assert.ok(place.left >= 0);
  assert.ok(place.top + place.maxHeight <= 360);
  assert.ok(place.left + place.width <= 390);
});

test('a phone menu stays above the bottom dock', () => {
  const place = menuOrigin({ x: 370, y: 500 }, { width: 390, height: 844 - 72 });
  assert.ok(place.top >= 0);
  assert.ok(place.top + place.maxHeight <= 844 - 72);
  assert.ok(place.left + place.width <= 390);
});
