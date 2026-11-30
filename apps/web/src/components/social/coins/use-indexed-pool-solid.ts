import { useEffect, useEffectEvent, useState } from "react";

import type { ActivityRow } from "@blast/core/modules/launchpad-contract/activity.ts";
import { compareEventCursors } from "@blast/core/modules/launchpad-contract/cursor.ts";
import type { PoolQuote } from "@blast/core/modules/social/portfolio/core-coins.ts";
import type { SolidCue } from "#web/components/launchpad/activity/SolidActivity.tsx";
import { solidFresh, solidLarge, solidNativeAmount } from "#web/components/launchpad/activity/solid-event.ts";
import { tabMarketStream, type MarketTrade } from "#web/components/launchpad/market-stream-hub.ts";

/** Observe the page's already-subscribed pools, including secondary pools such as SUI's Bluefin pool. */
export function useIndexedPoolSolid(coin: string, pools: readonly string[], quote: PoolQuote, enabled: boolean) {
  const [latest, setLatest] = useState<Readonly<{ coin: string; cue: SolidCue }> | null>(null);
  const [history, setHistory] = useState<Readonly<{ coin: string; cue: SolidCue }> | null>(null);
  const retain = (cue: SolidCue) => setLatest((prior) => (
    prior?.coin === coin && compareEventCursors(prior.cue.cursor, cue.cursor) >= 0 ? prior : { coin, cue }
  ));
  const receive = useEffectEvent(({ trade, poolKey, historical }: MarketTrade) => {
    if (!pools.includes(poolKey) || trade.kind !== "swap") return;
    const amount = solidNativeAmount(trade.quoteAmount, quote.decimals, quote.symbol);
    if (amount) retain({
      cursor: trade.cursor, kind: trade.side, amount, venue: poolKey.split(":")[0],
      large: solidLarge(trade.volumeUsd), fresh: !historical && !document.hidden && solidFresh(trade.timestampMs, Date.now()),
    });
  });
  useEffect(() => {
    if (!enabled) return;
    return tabMarketStream()?.observe(coin, { live: () => {}, trade: (frame) => receive(frame) });
  }, [enabled, coin]);

  return {
    cue: latest?.coin === coin ? latest.cue : null,
    history: history?.coin === coin ? history.cue : null,
    showHistory(row: ActivityRow | null) {
      if (!row || (row.kind !== "venue_buy" && row.kind !== "venue_sell") || row.amounts.quote === null) {
        setHistory(null);
        return;
      }
      const amount = solidNativeAmount(row.amounts.quote, quote.decimals, quote.symbol);
      setHistory(amount ? { coin, cue: {
        cursor: row.position, kind: row.kind === "venue_buy" ? "buy" : "sell", amount,
        fresh: false, venue: row.source?.split(":")[0], large: solidLarge(row.volumeUsd),
      } } : null);
    },
  };
}
