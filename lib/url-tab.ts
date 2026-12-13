// A tab (or filter) that lives in the query string, so leaving the screen and
// coming back — by a back arrow, the browser's Back, or a refresh — lands on
// the tab you left, not the default one.
//
// Read after mount rather than during render: useSearchParams would force a
// Suspense boundary around the whole page, and reading window.location in a
// state initialiser would mismatch on hydration. Written with replaceState —
// switching tabs is not a navigation, so it adds no history entry and does not
// remount anything. history.state is passed through because the Next router
// keeps its own state there; dropping it turns the next Back into a full reload.

import { useCallback, useEffect, useState } from "react";

export function readUrlParam(key: string): string | null {
  if (typeof window === "undefined") return null;
  return new URLSearchParams(window.location.search).get(key);
}

export function writeUrlParam(key: string, value: string | null) {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  if (value === null) url.searchParams.delete(key);
  else url.searchParams.set(key, value);
  window.history.replaceState(window.history.state, "", url.toString());
}

/**
 * `[value, setValue]` for a tab kept in `?key=`. Values outside `allowed` are
 * ignored (a stale or hand-typed link opens on `initial`). The default is left
 * out of the URL so plain links stay plain.
 */
export function useUrlTab<T extends string>(key: string, allowed: readonly T[], initial: T): [T, (next: T) => void] {
  const [value, setValue] = useState<T>(initial);

  useEffect(() => {
    const v = readUrlParam(key);
    if (v && (allowed as readonly string[]).includes(v)) setValue(v as T);
    // `allowed` is a constant list at every call site.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const set = useCallback((next: T) => {
    setValue(next);
    writeUrlParam(key, next === initial ? null : next);
  }, [key, initial]);

  return [value, set];
}
