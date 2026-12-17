/** A right-click that barely moves opens the menu. A drag keeps orbiting. */
export const CONTEXT_DRAG_PX = 8;
export const CONTEXT_HOLD_MS = 550;

export function contextGesture(
  movedPx: number,
  pointer: 'mouse' | 'touch',
  heldMs: number,
): 'menu' | 'orbit' | 'ignore' {
  if (movedPx >= CONTEXT_DRAG_PX) return pointer === 'mouse' ? 'orbit' : 'ignore';
  if (pointer === 'mouse') return 'menu';
  return heldMs >= CONTEXT_HOLD_MS ? 'menu' : 'ignore';
}
