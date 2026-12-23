export type InspectGesture = {
  button?: number;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  contextMenuAt?: number;
  now?: number;
};

/** A deliberate primary click. Right-click, modified clicks, and the menu gesture do not inspect. */
export function inspectClickAllowed(input: InspectGesture): boolean {
  if (input.button != null && input.button !== 0) return false;
  if (input.ctrlKey || input.metaKey || input.altKey) return false;
  if (
    input.contextMenuAt != null
    && input.contextMenuAt > 0
    && input.now != null
    && input.now - input.contextMenuAt < 500
  ) return false;
  return true;
}
