import type { PriceAlert } from "@blast/core/web/contracts/price-alerts.ts";
import { useMemo } from "react";

import { signal, useSignal } from "#web/components/charts/kline/signal.ts";
import { levelKey } from "./price-alert-model.ts";
import type { PriceAlertCalls } from "./use-price-alerts.ts";

/** Stands for an alert that is not set yet among the busy ones. */
export const NEW_ALERT = "new";

export type AlertChanges = Pick<PriceAlertCalls, "save" | "remove"> & Readonly<{
  /** The alerts with a change on its way: they hold still, and take no other one. */
  busy: ReadonlySet<string>;
}>;

/** What has a change on its way, on every chart of the page: one that is drawn anew finds it still busy. An account that leaves ends its own changes. */
const taken = signal<ReadonlySet<string>>(new Set());

async function change(names: readonly string[], work: () => Promise<boolean>): Promise<boolean> {
  if (names.some((name) => taken.get().has(name))) return false;
  taken.set(new Set([...taken.get(), ...names]));
  try {
    return await work();
  } finally {
    const left = new Set(taken.get());
    names.forEach((name) => left.delete(name));
    taken.set(left);
  }
}

/** One change of an alert at a time, and one alert for an amount: what is asked of one that has a change on its way is not done. */
export function useAlertChanges(calls: PriceAlertCalls | null, alerts: readonly PriceAlert[] | undefined): AlertChanges | null {
  const busy = useSignal(taken);
  return useMemo(() => {
    if (!calls || !alerts) return null;
    const isKnown = (id: string) => alerts.some(({ alert_id }) => alert_id === id);
    return {
      busy,
      save: (id, put) => change([id, ...isKnown(id) ? [] : [NEW_ALERT], `${put.coin_type} ${levelKey(put)}`], () => calls.save(id, put)),
      remove: (id) => change([id], () => calls.remove(id)),
    };
  }, [calls, alerts, busy]);
}
