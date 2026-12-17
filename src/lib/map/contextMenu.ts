/** A right-click that barely moves opens the menu. A drag keeps orbiting. */
export const CONTEXT_DRAG_PX = 8;
export const CONTEXT_HOLD_MS = 550;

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

type MapHost = {
  getCanvas?: () => EventTarget | null;
  getContainer?: () => EventTarget | null;
};

/**
 * Listeners attach only after the map exists. The first render often runs
 * while the ref is still null, so the caller passes `ready` and calls this
 * again when the map loads.
 */
export function menuTargets(ready: boolean, map: MapHost | null | undefined): EventTarget[] {
  if (!ready || !map) return [];
  const canvas = map.getCanvas?.() ?? null;
  const container = map.getContainer?.() ?? null;
  const out: EventTarget[] = [];
  if (canvas) out.push(canvas);
  if (container && container !== canvas) out.push(container);
  return out;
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
  let holding: ReturnType<typeof setTimeout> | undefined;
  const onDown = (event: PointerEvent) => {
    const mouseRight = event.pointerType === 'mouse' && event.button === 2;
    const touch = event.pointerType === 'touch';
    if (!mouseRight && !touch) return;
    originX = event.clientX;
    originY = event.clientY;
    moved = 0;
    downAt = typeof performance !== 'undefined' ? performance.now() : 0;
    globalThis.clearTimeout(holding);
    if (touch) {
      holding = globalThis.setTimeout(() => {
        if (contextGesture(moved, 'touch', CONTEXT_HOLD_MS) === 'menu') open({ x: originX, y: originY });
      }, CONTEXT_HOLD_MS);
    }
  };
  const onMove = (event: PointerEvent) => {
    moved = Math.max(moved, Math.hypot(event.clientX - originX, event.clientY - originY));
    if (moved >= CONTEXT_DRAG_PX) globalThis.clearTimeout(holding);
  };
  const onContext = (event: MouseEvent) => {
    const held = (typeof performance !== 'undefined' ? performance.now() : 0) - downAt;
    const gesture = contextGesture(moved, 'mouse', held);
    event.preventDefault();
    if (gesture !== 'menu') return;
    open({ x: event.clientX, y: event.clientY });
  };
  const onUp = () => globalThis.clearTimeout(holding);
  const root: EventTarget = typeof window !== 'undefined' ? window : node;
  node.addEventListener('pointerdown', onDown);
  node.addEventListener('pointermove', onMove);
  root.addEventListener('pointerup', onUp);
  node.addEventListener('contextmenu', onContext);
  return () => {
    node.removeEventListener('pointerdown', onDown);
    node.removeEventListener('pointermove', onMove);
    root.removeEventListener('pointerup', onUp);
    node.removeEventListener('contextmenu', onContext);
    globalThis.clearTimeout(holding);
  };
}
