import { useSyncExternalStore } from "react";
import { SHELL_PHONE_QUERY } from "#web/components/blast-ui/nav.ts";

const mobileChartQuery = `${SHELL_PHONE_QUERY}, (pointer: coarse)`;

/** The narrowest phones: their coin page writes a candle's prices in two rows (`KLineCoinChart.module.css`). */
const narrowChartQuery = "(width < 22rem)";

const matches = (query: string) => window.matchMedia?.(query).matches ?? false;
const subscribeTo = (text: string) => (onChange: () => void) => {
  const query = window.matchMedia?.(text);
  query?.addEventListener("change", onChange);
  return () => query?.removeEventListener("change", onChange);
};
const subscribe = subscribeTo(mobileChartQuery);
const subscribeNarrow = subscribeTo(narrowChartQuery);
const mobileChartLayout = () => matches(mobileChartQuery);
const narrowChart = () => matches(narrowChartQuery);

/** A narrow window can still have a mouse. */
export function desktopChartInput() {
  return !mobileChartLayout() || window.matchMedia("(pointer: fine)").matches;
}

export function useMobileChartLayout(): boolean {
  return useSyncExternalStore(subscribe, mobileChartLayout, () => false);
}

export function useNarrowChart(): boolean {
  return useSyncExternalStore(subscribeNarrow, narrowChart, () => false);
}
