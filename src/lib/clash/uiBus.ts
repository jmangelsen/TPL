let clash = false;
const listeners = new Set<() => void>();

export function readClash(): boolean {
  return clash;
}

export function writeClash(on: boolean): void {
  if (on === clash) return;
  clash = on;
  for (const listener of listeners) listener();
}

export function toggleClash(): void {
  writeClash(!clash);
}

export function subscribeClash(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
