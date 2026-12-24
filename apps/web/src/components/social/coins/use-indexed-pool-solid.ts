import { useEffect, useEffectEvent, useState } from "react";

import type { ActivityRow } from "@blast/core/modules/launchpad-contract/activity.ts";
import { compareEventCursors } from "@blast/core/modules/launchpad-contract/cursor.ts";
import type { PoolQuote } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { solidFresh } from "#web/components/launchpad/activity/solid-event.ts";
import type { CoinTradeCue } from "#web/components/launchpad/chart/chart-trade-context.ts";
import { tabMarketStream, type MarketTrade } from "#web/components/launchpad/market-stream-hub.ts";

/** A pool's trade in the page's quote coin; one worth nothing never replaces the last. */
function quotedCue(trade: CoinTradeCue["trade"], quote: PoolQuote, details: Pick<CoinTradeCue, "receivedAt" | "venue" | "pool" | "tradeUsd">): CoinTradeCue | null {
  if (trade.quoteAmount <= 0n) return null;
  return { trade, ...details, decimals: quote.decimals, symbol: quote.symbol, quoteType: quote.coinType };
}

/** Observe the page's already-subscribed pools, including secondary pools such as SUI's Bluefin pool. */
export function useIndexedPoolSolid(coin: string, pools: readonly string[], quote: PoolQuote, enabled: boolean) {
  const [latest, setLatest] = useState<Readonly<{ coin: string; cue: CoinTradeCue }> | null>(null);
  const retain = (cue: CoinTradeCue) => setLatest((prior) => (
    prior?.coin === coin && compareEventCursors(prior.cue.trade.cursor, cue.trade.cursor) >= 0 ? prior : { coin, cue }
  ));
  const receive = useEffectEvent(({ trade, poolKey, historical }: MarketTrade) => {
    if (!pools.includes(poolKey) || trade.kind !== "swap") return;
    const { cursor, timestampMs, side, quoteAmount, trader, volumeUsd: tradeUsd } = trade;
    const fresh = !historical && !document.hidden && solidFresh(timestampMs, Date.now());
    const cue = quotedCue({ cursor, timestampMs, side, quoteAmount, trader }, quote, { receivedAt: fresh ? performance.now() : null, venue: poolKey.split(":")[0], pool: poolKey, tradeUsd });
    if (cue) retain(cue);
  });
  useEffect(() => {
    const hub = enabled ? tabMarketStream() : null;
    if (!hub) return;
    const stop = hub.observe(coin, { live: () => {}, trade: (frame) => receive(frame) });
    return () => {
      stop();
      setLatest((prior) => prior?.coin === coin && prior.cue.receivedAt !== null
        ? { coin, cue: { ...prior.cue, receivedAt: null } }
        : prior);
    };
  }, [enabled, coin]);

  if (latest?.coin !== coin) return null;
  return enabled ? latest.cue : { ...latest.cue, receivedAt: null };
}

export function indexedHistoryCue(row: ActivityRow | null, quote: PoolQuote): CoinTradeCue | null {
  if (!row || (row.kind !== "venue_buy" && row.kind !== "venue_sell") || row.amounts.quote === null) return null;
  const side = row.kind === "venue_buy" ? "buy" : "sell";
  return quotedCue({ cursor: row.position, timestampMs: row.timestampMs, side, quoteAmount: row.amounts.quote, trader: row.actor }, quote,
    { receivedAt: null, venue: row.source?.split(":")[0], pool: row.source ?? undefined, tradeUsd: row.volumeUsd });
}
