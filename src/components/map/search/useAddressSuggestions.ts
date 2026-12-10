import { useEffect, useState } from "react";
import { preloadZcta, suggestAddresses } from "../../../lib/geocode/client";
import type { AddressSuggestion } from "../../../lib/geocode/types";

const DEBOUNCE_MS = 320;

/** ZIP centroids resolve immediately. Street and place queries wait at least 320 ms. */
export function useAddressSuggestions(query: string, enabled: boolean) {
  const [results, setResults] = useState<AddressSuggestion[]>([]);
  const [loading, setLoading] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    if (enabled) void preloadZcta();
  }, [enabled]);

  useEffect(() => {
    if (!enabled) {
      setResults([]);
      setNote(null);
      setLoading(false);
      return;
    }
    const q = query.trim();
    const zipNow = /^(\d{5})(?:-\d{4})?$/.test(q);
    if (!zipNow && q.length < 3) {
      setResults([]);
      setNote(null);
      setLoading(false);
      return;
    }
    let live = true;
    setLoading(true);
    const delay = zipNow ? 0 : DEBOUNCE_MS;
    const timer = setTimeout(() => {
      suggestAddresses(q).then((out) => {
        if (!live) return;
        setResults(out.results);
        setNote(out.note);
        setLoading(false);
      });
    }, delay);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [query, enabled]);

  return { results, loading, note };
}
