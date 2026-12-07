import { useCallback, useEffect, useRef, useState } from "react";

interface Options {
  /** Re-fetch every N ms while the tab is visible. Changing it takes effect immediately. */
  pollMs?: number;
}

/**
 * Loads data and optionally keeps it fresh by polling. Errors during a
 * background poll keep the last good data on screen and set `error`.
 */
export function useResource<T>(fetcher: () => Promise<T>, deps: unknown[], { pollMs }: Options = {}) {
  const [data, setData] = useState<T | undefined>(undefined);
  const [error, setError] = useState<unknown>(undefined);
  const [loading, setLoading] = useState(true);

  // Ignore responses from a previous `deps` after it changes.
  const generation = useRef(0);
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;

  const load = useCallback(async (gen: number) => {
    try {
      const result = await fetcherRef.current();
      if (gen !== generation.current) return;
      setData(result);
      setError(undefined);
    } catch (err) {
      if (gen !== generation.current) return;
      setError(err);
    } finally {
      if (gen === generation.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const gen = ++generation.current;
    setData(undefined);
    setError(undefined);
    setLoading(true);
    void load(gen);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  useEffect(() => {
    if (!pollMs) return;
    const id = window.setInterval(() => {
      if (!document.hidden) void load(generation.current);
    }, pollMs);
    return () => window.clearInterval(id);
  }, [pollMs, load]);

  const reload = useCallback(() => load(generation.current), [load]);

  return { data, error, loading, reload, setData };
}
