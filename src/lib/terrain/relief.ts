/**
 * Relief starts at true scale on every load.
 * A stored value or a URL param must not bring the last session's slider back.
 */

const RELIEF_PARAMS = ['relief', 'exag', 'exaggeration', 'terrain'];

export interface ReliefStorage {
  length: number;
  key(index: number): string | null;
  removeItem(key: string): void;
}

export function reliefOnLoad(): number {
  return 1;
}

/** Drop relief keys from storage and relief params from a URL. Returns the cleaned path. */
export function forgetSavedRelief(storage: ReliefStorage | null, href = ''): string {
  if (storage) {
    const keys: string[] = [];
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (key) keys.push(key);
    }
    for (const key of keys) {
      if (/relief|exaggerat/i.test(key)) storage.removeItem(key);
    }
  }
  if (!href) return '';
  let url: URL;
  try {
    url = new URL(href, 'http://localhost');
  } catch {
    return '';
  }
  for (const key of RELIEF_PARAMS) url.searchParams.delete(key);
  const search = url.searchParams.toString();
  return `${url.pathname}${search ? `?${search}` : ''}${url.hash}`;
}
