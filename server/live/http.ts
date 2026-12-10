const USER_AGENT = "TPL-LiveFeeds/1.0 (research map; Research@aiphysicallayer.com)";

export async function fetchText(url: string, timeoutMs = 30_000): Promise<string> {
  const response = await fetch(url, {
    headers: {
      "User-Agent": USER_AGENT,
      Accept: "application/geo+json, application/json;q=0.9, text/plain;q=0.8, */*;q=0.1",
    },
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} for ${url}: ${text.slice(0, 180).replace(/\s+/g, " ")}`);
  }
  return text;
}

export function parseJson<T>(text: string, url: string): T {
  const trimmed = text.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) {
    throw new Error(`Non-JSON response from ${url}: ${trimmed.slice(0, 120).replace(/\s+/g, " ")}`);
  }
  return JSON.parse(trimmed) as T;
}

export async function fetchJson<T>(url: string, timeoutMs = 30_000): Promise<T> {
  const text = await fetchText(url, timeoutMs);
  return parseJson<T>(text, url);
}
