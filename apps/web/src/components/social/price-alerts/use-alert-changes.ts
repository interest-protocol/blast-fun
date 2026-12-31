import type { PriceAlert } from "@blast/core/web/contracts/price-alerts.ts";
import { useMemo, useRef, useState } from "react";

import { levelKey } from "./price-alert-model.ts";
import type { PriceAlertCalls } from "./use-price-alerts.ts";

/** Stands for an alert that is not set yet among the busy ones. */
export const NEW_ALERT = "new";

export type AlertChanges = Pick<PriceAlertCalls, "save" | "remove"> & Readonly<{
  /** The alerts with a change on its way: they hold still, and take no other one. */
  busy: ReadonlySet<string>;
}>;

/**
 * One change of an alert at a time, and one alert for an amount: what is asked of one that has a change on its way is not
 * done. Kept above the chart, which is drawn anew for each candle size.
 */
export function useAlertChanges(calls: PriceAlertCalls | null, alerts: readonly PriceAlert[] | undefined): AlertChanges | null {
  const under = useRef(new Set<string>());
  const [busy, setBusy] = useState<ReadonlySet<string>>(() => new Set());
  return useMemo(() => {
    if (!calls || !alerts) return null;
    const change = (names: readonly string[], work: () => Promise<boolean>) => {
      const { current } = under;
      if (names.some((name) => current.has(name))) return Promise.resolve(false);
      for (const name of names) current.add(name);
      setBusy(new Set(current));
      return work().finally(() => {
        for (const name of names) current.delete(name);
        setBusy(new Set(current));
      });
    };
    const isKnown = (id: string) => alerts.some(({ alert_id }) => alert_id === id);
    return {
      busy,
      save: (id, put) => change([isKnown(id) ? id : NEW_ALERT, `${put.coin_type} ${levelKey(put)}`], () => calls.save(id, put)),
      remove: (id) => change([id], () => calls.remove(id)),
    };
  }, [calls, alerts, busy]);
}
