import { useEffect, useState } from "react";

import { exactDecimal } from "@blast/core/lib/exact-amount.ts";
import { loadCoinRenderer } from "#web/components/charts/kline/coin-renderer.ts";
import { useTradesListed, useWalletTrades } from "#web/components/launchpad/activity/wallet-trades.tsx";
import type { DrawnSeries } from "./chart-geometry";

/** The longest a coin's first draw waits for its trade list. */
export const LAST_TRADE_WAIT_MS = 300;

type FirstDraw = Readonly<{
  /** The coin on the chart; another one waits anew. */
  coin: string | null;
  interval: string;
  /** What the chart is about to draw; null while it has nothing. */
  drawn: readonly DrawnSeries[] | null;
  /** The quote coin's dollars; null for a chart priced in the quote coin. */
  quoteUsd: string | null | undefined;
  /** Whether the page has a trade list. */
  listed: boolean;
}>;

/** How many trades the newest traded candle holds. */
function newestTrades(drawn: readonly DrawnSeries[]): number {
  const newest = drawn.flatMap(({ page }) => page.candles.findLast(({ trades }) => trades > 0) ?? []);
  return newest.reduce((last, candle) => candle.bucketStart > last.bucketStart ? candle : last, { bucketStart: -1, trades: 0 }).trades;
}

/**
 * Whether a coin's first draw still waits for the trade list, which says what the newest candle's last trade paid in
 * dollars. Without it a candle of several trades closes at their average and moves once the list is there. The two reads
 * start together, so the list is mostly in time; a late or failed one leaves the draw as it was. A drawn chart never
 * waits again, whatever its interval.
 */
export function useLastTradeWait({ coin, interval, drawn, quoteUsd, listed }: FirstDraw): boolean {
  const trades = useWalletTrades();
  const coming = useTradesListed();
  const [first, setFirst] = useState({ coin, interval, done: false });
  const current = first.coin === coin ? first : { coin, interval, done: false };
  const waits = listed && coming && !current.done && current.interval === interval && drawn !== null
    && trades.length === 0 && exactDecimal(quoteUsd) !== null && newestTrades(drawn) > 1;
  const done = current.done || current.interval !== interval || (drawn !== null && !waits);
  if (current !== first || done !== first.done) setFirst({ ...current, done });
  useEffect(() => {
    if (!waits) return;
    // The chart's own code loads meanwhile, as it does for a chart that draws at once.
    void loadCoinRenderer().catch(() => undefined);
    const timer = window.setTimeout(() => setFirst((held) => held.coin === coin ? { ...held, done: true } : held), LAST_TRADE_WAIT_MS);
    return () => window.clearTimeout(timer);
  }, [waits, coin]);
  return waits;
}
