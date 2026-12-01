"use client";

import { useSyncExternalStore } from "react";

const noop = () => () => {};

/**
 * False during server rendering and hydration, true afterwards. Use it for UI that depends on the
 * viewer's time zone or locale (dates bucketed by local day, local time formatting) so the server
 * never renders a version that differs from the browser's.
 */
export function useIsClient() {
  return useSyncExternalStore(
    noop,
    () => true,
    () => false,
  );
}
