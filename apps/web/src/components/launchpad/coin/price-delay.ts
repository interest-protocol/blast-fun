"use client";

import { useEffect, useState } from "react";

import { useCoinPriceCurrency } from "#web/components/blast-ui/blocks/coin/price-currency.ts";
import { useServiceNotice } from "#web/components/blast-ui/service-notices.ts";
import { FIRST_JOIN_MS } from "#web/components/blast-ui/service-status.ts";
import type { ChartPriceRead } from "../chart/chart-live-price.ts";
import { tabMarketStream, type MarketStreamState } from "../market-stream-hub.ts";

/** An ordinary reconnect is over by then, so a short drop says nothing. */
export const PRICE_DELAY_MS = 3_000;
/** What the header's status icon says while it is yellow for a late price. */
export const PRICE_DELAY_NOTICE = "Reconnecting · Prices may be delayed";

type StreamView = Readonly<{ pools?: ReadonlyMap<string, MarketStreamState>; late?: boolean }>;

/** The coin's pools on the tab's stream, and whether the market behind it stopped moving. */
function useStreamView(coinType: string | null): StreamView {
  const [view, setView] = useState<StreamView>({});
  useEffect(() => {
    if (!coinType) return;
    const stop = tabMarketStream()?.observe(coinType, { live: (_live, pools, late) => setView({ pools, late }), trade: () => {} });
    return () => stop?.();
  }, [coinType]);
  return view;
}

/** The shown price's pool. A price that ended for lack of live data still names it: its dash is delayed too. */
function useShownPool(shown: string | undefined): string | undefined {
  const [poolKey, setPoolKey] = useState(shown);
  if (shown !== undefined && shown !== poolKey) setPoolKey(shown);
  return shown ?? poolKey;
}

/** True once `waiting` has lasted `patience` in view. A hidden tab lets its stream go, so it starts over when shown. */
function useOverdue(waiting: boolean, patience: number): boolean {
  const [overdue, setOverdue] = useState(false);
  if (overdue && !waiting) setOverdue(false);
  useEffect(() => {
    if (!waiting) return;
    let timer: number | undefined;
    const arm = () => {
      window.clearTimeout(timer);
      if (!document.hidden) timer = window.setTimeout(() => setOverdue(true), patience);
    };
    arm();
    document.addEventListener("visibilitychange", arm);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", arm);
    };
  }, [waiting, patience]);
  return overdue;
}

/** A pool the stream does not serve: its page reads on a timer by design. */
const UNSERVED: ReadonlySet<MarketStreamState | undefined> = new Set([undefined, "unavailable", "over_budget"]);

/** The state behind the headline: its price's pool, or before any price the worst of the pools that can give one. */
function streamState(pools: StreamView["pools"], poolKey: string | undefined): MarketStreamState | undefined {
  if (poolKey !== undefined) return pools?.get(poolKey);
  const served = [...pools ?? []].filter(([, state]) => !UNSERVED.has(state));
  // A coin with a venue pool has left its curve.
  const venues = served.filter(([key]) => !key.startsWith("blast_curve:"));
  const states = (venues.length ? venues : served).map(([, state]) => state);
  return states.find((state) => state !== "live") ?? states[0];
}

/**
 * Whether the headline price has gone too long without live data behind it: its pool is not live, or it is
 * and the price, or the dollar rate behind it, has not caught up yet. The price stays, marked, and the header's status says why. A pool the
 * stream never served is not late.
 */
export function usePriceDelay(coinType: string | null, price: ChartPriceRead | null): boolean {
  const shown = price?.price != null ? price : null;
  const { pools, late = false } = useStreamView(coinType);
  const state = streamState(pools, useShownPool(shown?.poolKey));
  const live = state === "live";
  const [joined, setJoined] = useState(false);
  if (live && !joined) setJoined(true);
  const stalled = late || state === "stale";
  const rateLate = useCoinPriceCurrency()?.late === true;
  const behind = !live || stalled || rateLate || shown?.behindFence === true;
  // A price kept from before the tab was away was live once, whatever its pool says now.
  const known = joined || shown?.retained === true;
  const wait = known ? PRICE_DELAY_MS : FIRST_JOIN_MS;
  // The relay itself already waited for a stalled source.
  const patience = stalled ? 0 : wait;
  const delayed = useOverdue(behind && (rateLate || known || !UNSERVED.has(state)), patience);
  useServiceNotice(delayed ? PRICE_DELAY_NOTICE : null);
  return delayed;
}
