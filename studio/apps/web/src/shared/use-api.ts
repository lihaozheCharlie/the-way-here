import { useEffect, useRef, useState } from "react";
import { api } from "../api";

/** `error` means a load failed with nothing to show. A failed refresh keeps `data` and reports through `refreshError` until a refresh succeeds. */
export function useApi<T>(url: string, revision = 0): { data?: T; loading: boolean; error?: string; refreshError?: string } {
  const [data, setData] = useState<T>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();
  const [refreshError, setRefreshError] = useState<string>();
  const currentUrl = useRef(url);
  const hasData = useRef(false);
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const urlChanged = currentUrl.current !== url;
    currentUrl.current = url;
    if (urlChanged) {
      hasData.current = false;
      setData(undefined);
      setRefreshError(undefined);
    }
    if (!url) {
      setLoading(false);
      setError(undefined);
      return;
    }
    if (!hasData.current) setLoading(true);
    setError(undefined);
    api<T>(url, { signal: controller.signal })
      .then((result) => {
        if (!active) return;
        hasData.current = true;
        setData(result);
        setRefreshError(undefined);
      })
      .catch((reason) => {
        if (!active || reason?.name === "AbortError") return;
        const message = reason instanceof Error ? reason.message : String(reason);
        if (hasData.current) setRefreshError(message);
        else setError(message);
      })
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
      controller.abort();
    };
  }, [url, revision]);
  return { data, loading, error, refreshError };
}
