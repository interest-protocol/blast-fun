import { useSyncExternalStore } from "react";
import { SHELL_PHONE_QUERY } from "#web/components/blast-ui/nav.ts";

const mobileChartQuery = `${SHELL_PHONE_QUERY}, (pointer: coarse)`;

function subscribe(onChange: () => void) {
  const query = window.matchMedia?.(mobileChartQuery);
  query?.addEventListener("change", onChange);
  return () => query?.removeEventListener("change", onChange);
}

function mobileChartLayout() {
  return window.matchMedia?.(mobileChartQuery).matches ?? false;
}

/** A narrow window can still have a mouse. */
export function desktopChartInput() {
  return !mobileChartLayout() || window.matchMedia("(pointer: fine)").matches;
}

export function useMobileChartLayout(): boolean {
  return useSyncExternalStore(subscribe, mobileChartLayout, () => false);
}
