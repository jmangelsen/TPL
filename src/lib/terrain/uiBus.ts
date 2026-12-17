/** Off on load. A 50 ft contour field on the foothills reads as white ripple bands. */
let contours = false;
const listeners = new Set<() => void>();

export function readContours(): boolean {
  return contours;
}

export function writeContours(on: boolean): void {
  if (on === contours) return;
  contours = on;
  for (const listener of listeners) listener();
}

export function toggleContours(): void {
  writeContours(!contours);
}

export function subscribeContours(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
