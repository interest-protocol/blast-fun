import { useEffect, useEffectEvent, useState } from "react";

import type { ActivityRow } from "@blast/core/modules/launchpad-contract/activity.ts";
import { compareEventCursors } from "@blast/core/modules/launchpad-contract/cursor.ts";
import type { PoolQuote } from "@blast/core/modules/social/coins/coin-catalog.ts";
import type { SolidCue } from "#web/components/launchpad/activity/SolidActivity.tsx";
import { solidFresh, solidLarge, solidNativeAmount } from "#web/components/launchpad/activity/solid-event.ts";
import { tabMarketStream, type MarketTrade } from "#web/components/launchpad/market-stream-hub.ts";

/** Observe the page's already-subscribed pools, including secondary pools such as SUI's Bluefin pool. */
export function useIndexedPoolSolid(coin: string, pools: readonly string[], quote: PoolQuote, enabled: boolean) {
  const [latest, setLatest] = useState<Readonly<{ coin: string; cue: SolidCue }> | null>(null);
  const retain = (cue: SolidCue) => setLatest((prior) => (
    prior?.coin === coin && compareEventCursors(prior.cue.cursor, cue.cursor) >= 0 ? prior : { coin, cue }
  ));
  const receive = useEffectEvent(({ trade, poolKey, historical }: MarketTrade) => {
    if (!pools.includes(poolKey) || trade.kind !== "swap") return;
    const amount = solidNativeAmount(trade.quoteAmount, quote.decimals, quote.symbol);
    if (amount) retain({
      cursor: trade.cursor, kind: trade.side, amount, trader: trade.trader, venue: poolKey.split(":")[0],
      large: solidLarge(trade.volumeUsd), fresh: !historical && !document.hidden && solidFresh(trade.timestampMs, Date.now()),
    });
  });
  useEffect(() => {
    const hub = enabled ? tabMarketStream() : null;
    if (!hub) return;
    const stop = hub.observe(coin, { live: () => {}, trade: (frame) => receive(frame) });
    return () => {
      stop();
      setLatest((prior) => prior?.coin === coin && prior.cue.fresh
        ? { coin, cue: { ...prior.cue, fresh: false } }
        : prior);
    };
  }, [enabled, coin]);

  if (latest?.coin !== coin) return null;
  return enabled ? latest.cue : { ...latest.cue, fresh: false };
}

export function indexedHistoryCue(row: ActivityRow | null, quote: PoolQuote): SolidCue | null {
  if (!row || (row.kind !== "venue_buy" && row.kind !== "venue_sell") || row.amounts.quote === null) return null;
  const amount = solidNativeAmount(row.amounts.quote, quote.decimals, quote.symbol);
  return amount ? {
    cursor: row.position, kind: row.kind === "venue_buy" ? "buy" : "sell", amount, trader: row.actor,
    fresh: false, venue: row.source?.split(":")[0], large: solidLarge(row.volumeUsd),
  } : null;
}
