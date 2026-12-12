import { useCallback, useEffect, useState } from "react";

/** Load something once and on demand. `reload` refetches without clearing what's shown. */
export function useFetch<T>(load: (() => Promise<T>) | null, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(load !== null);

  const reload = useCallback(async () => {
    if (!load) return;
    try {
      setData(await load());
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "something went wrong");
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  useEffect(() => {
    setLoading(load !== null);
    void reload();
  }, [reload]); // eslint-disable-line react-hooks/exhaustive-deps

  return { data, error, loading, reload };
}
