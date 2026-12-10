export interface DataAsOf {
  /** YYYY-MM-DD from public/data/grid-graph.json "built", when the file header can be read. */
  built: string | null;
  label: string;
  note: string;
}

const STATIC_NOTE = 'Plants: EIA-860. Lines and substations: HIFLD, drawn from the same static power tiles as the public map. Data centers: the small TPL sample file shipped with the app. Not a live or real-time feed.';

/** Read the grid-graph build stamp without downloading the whole graph. */
export async function loadDataAsOf(): Promise<DataAsOf> {
  let built: string | null = null;
  try {
    const resp = await fetch('/data/grid-graph.json');
    if (resp.ok && resp.body) {
      const reader = resp.body.getReader();
      const { value } = await reader.read();
      await reader.cancel().catch(() => undefined);
      const head = new TextDecoder().decode(value ?? new Uint8Array());
      built = head.match(/"built"\s*:\s*"(\d{4}-\d{2}-\d{2})"/)?.[1] ?? null;
    }
  } catch {
    built = null;
  }
  return {
    built,
    label: built ? `Data as of ${built}` : 'Static extract (as-of date not in the file header)',
    note: built ? `Grid index built ${built}. ${STATIC_NOTE}` : STATIC_NOTE,
  };
}
