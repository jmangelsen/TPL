/** A right-click that barely moves opens the menu. A drag keeps orbiting. */
export const CONTEXT_DRAG_PX = 8;
export const CONTEXT_HOLD_MS = 550;
export const CONTEXT_MENU_W = 260;
export const CONTEXT_MENU_H = 420;

export interface MenuPoint {
  x: number;
  y: number;
}

export function contextGesture(
  movedPx: number,
  pointer: 'mouse' | 'touch',
  heldMs: number,
): 'menu' | 'orbit' | 'ignore' {
  if (movedPx >= CONTEXT_DRAG_PX) return pointer === 'mouse' ? 'orbit' : 'ignore';
  if (pointer === 'mouse') return 'menu';
  return heldMs >= CONTEXT_HOLD_MS ? 'menu' : 'ignore';
}

/** Keep the menu on screen. A short viewport must not push the top above 0. */
export function menuOrigin(
  at: MenuPoint,
  viewport: { width: number; height: number },
  size: { width: number; height: number } = { width: CONTEXT_MENU_W, height: CONTEXT_MENU_H },
): { left: number; top: number; width: number; maxHeight: number } {
  const pad = 8;
  const width = Math.min(size.width, Math.max(160, viewport.width - pad * 2));
  const maxHeight = Math.min(size.height, Math.max(160, viewport.height - pad * 2));
  const left = Math.max(pad, Math.min(at.x, viewport.width - width - pad));
  const top = Math.max(pad, Math.min(at.y, viewport.height - maxHeight - pad));
  return { left, top, width, maxHeight };
}

type MapHost = {
  getCanvas?: () => EventTarget | null;
  getContainer?: () => EventTarget | null;
};

/**
 * Listeners attach only after the map exists. The first render often runs
 * while the ref is still null, so the caller passes `ready` and calls this
 * again when the map loads.
 * The canvas is the pointer target. Binding the container as well opened the
 * menu twice and counted one drag as two moves.
 */
export function menuTargets(ready: boolean, map: MapHost | null | undefined): EventTarget[] {
  if (!ready || !map) return [];
  const canvas = map.getCanvas?.() ?? null;
  if (canvas) return [canvas];
  const container = map.getContainer?.() ?? null;
  return container ? [container] : [];
}

/** Right-click and a phone long-press open the menu. A right-drag does not. */
export function bindContextMenu(
  target: EventTarget | null | undefined,
  open: (point: MenuPoint) => void,
): (() => void) | null {
  if (!target || typeof (target as HTMLElement).addEventListener !== 'function') return null;
  const node = target as HTMLElement;
  let originX = 0;
  let originY = 0;
  let moved = 0;
  let downAt = 0;
  let armed = false;
  let holding: ReturnType<typeof setTimeout> | undefined;
  const clearHold = () => {
    globalThis.clearTimeout(holding);
    holding = undefined;
  };
  const disarm = () => {
    armed = false;
    clearHold();
  };
  const onDown = (event: PointerEvent) => {
    const mouseRight = event.pointerType === 'mouse' && event.button === 2;
    const touch = event.pointerType === 'touch';
    if (!mouseRight && !touch) return;
    armed = true;
    originX = event.clientX;
    originY = event.clientY;
    moved = 0;
    downAt = typeof performance !== 'undefined' ? performance.now() : 0;
    clearHold();
    if (touch) {
      holding = globalThis.setTimeout(() => {
        if (!armed) return;
        if (contextGesture(moved, 'touch', CONTEXT_HOLD_MS) === 'menu') open({ x: originX, y: originY });
      }, CONTEXT_HOLD_MS);
    }
  };
  const onMove = (event: PointerEvent) => {
    // Trackpad hover and keyboard focus used to accumulate movement with no
    // right-button press, and the next contextmenu was treated as an orbit.
    if (!armed) return;
    moved = Math.max(moved, Math.hypot(event.clientX - originX, event.clientY - originY));
    if (moved >= CONTEXT_DRAG_PX) clearHold();
  };
  const onContext = (event: MouseEvent) => {
    const held = (typeof performance !== 'undefined' ? performance.now() : 0) - downAt;
    const gesture = contextGesture(moved, 'mouse', held);
    event.preventDefault();
    disarm();
    if (gesture !== 'menu') return;
    open({ x: event.clientX, y: event.clientY });
  };
  const onUp = () => disarm();
  const onCancel = () => disarm();
  const root: EventTarget = typeof window !== 'undefined' ? window : node;
  node.addEventListener('pointerdown', onDown);
  node.addEventListener('pointermove', onMove);
  node.addEventListener('pointercancel', onCancel);
  root.addEventListener('pointerup', onUp);
  root.addEventListener('pointercancel', onCancel);
  node.addEventListener('contextmenu', onContext);
  return () => {
    node.removeEventListener('pointerdown', onDown);
    node.removeEventListener('pointermove', onMove);
    node.removeEventListener('pointercancel', onCancel);
    root.removeEventListener('pointerup', onUp);
    root.removeEventListener('pointercancel', onCancel);
    node.removeEventListener('contextmenu', onContext);
    disarm();
  };
}
