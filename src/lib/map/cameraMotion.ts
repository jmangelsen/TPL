/**
 * A pan, zoom, or orbit is in progress. Heavy city and lighting rebuilds wait
 * until the camera settles so the basemap, terrain, and the last light overlay
 * stay on screen during the gesture.
 */

type Listener = () => void;

let moving = false;
const listeners = new Set<Listener>();

export function isCameraMoving(): boolean {
  return moving;
}

export function setCameraMoving(next: boolean): void {
  if (moving === next) return;
  moving = next;
  for (const listener of listeners) listener();
}

export function subscribeCameraMotion(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
