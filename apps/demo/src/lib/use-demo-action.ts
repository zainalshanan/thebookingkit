"use client";

import { useCallback, useEffect, useState, useSyncExternalStore, type DependencyList } from "react";

/** State returned by {@link useDemoAction} */
export interface DemoAction<T> {
  /** Latest result. Kept while a newer request is loading. */
  data: T | null;
  /** True until the request for the current dependencies has settled */
  loading: boolean;
  /** True if that request failed */
  failed: boolean;
  /** Run the request again */
  reload: () => void;
}

/**
 * Load data from a server action whenever its inputs change.
 *
 * Ignores responses to outdated inputs, so quickly switching a date or a
 * strategy never shows the previous choice's result, and reports failures
 * instead of leaving a spinner running forever.
 *
 * @param load - Calls the action, or null while its inputs aren't ready
 * @param deps - Inputs the request depends on
 */
export function useDemoAction<T>(
  load: (() => Promise<T>) | null,
  deps: DependencyList,
): DemoAction<T> {
  const [state, setState] = useState<{ data: T | null; loading: boolean; failed: boolean }>({
    data: null,
    loading: true,
    failed: false,
  });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!load) return;
    let outdated = false;
    setState((prev) => ({ ...prev, loading: true, failed: false }));
    load().then(
      (data) => {
        if (!outdated) setState({ data, loading: false, failed: false });
      },
      () => {
        if (!outdated) setState({ data: null, loading: false, failed: true });
      },
    );
    return () => {
      outdated = true;
    };
    // `load` is a new closure every render; `deps` says when it really changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, attempt]);

  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  return { ...state, reload };
}

const subscribeToNothing = () => () => {};

/**
 * Read a value that only the browser can know, such as today's date.
 *
 * This page is prerendered at build time. Rendering "tomorrow" directly would
 * bake the build date into the HTML and break hydration for everyone visiting
 * later, so this returns null for the prerender and the real value right after.
 *
 * @param read - Returns a primitive (compared with Object.is between renders)
 */
export function useClientValue<T extends string | number | boolean>(read: () => T): T | null {
  return useSyncExternalStore<T | null>(subscribeToNothing, read, () => null);
}
