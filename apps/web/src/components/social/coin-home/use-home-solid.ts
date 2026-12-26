import { useEffect, useEffectEvent, useRef, useState } from "react";

import { compareEventCursors } from "@blast/core/modules/launchpad-contract/cursor.ts";
import type { MarketTradeCue } from "@blast/core/modules/launchpad-contract/market-stream.ts";
import { coreCoin, indexedPoolCoin } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { createQuoteOf } from "@blast/core/web/contracts/create.ts";
import { useHidesOwn } from "#web/components/social/app-home/use-own-wallets.ts";
import type { SolidCue } from "#web/components/launchpad/activity/SolidActivity.tsx";
import { solidFresh, solidLarge, solidNativeAmount } from "#web/components/launchpad/activity/solid-event.ts";
import { coinKey } from "#web/components/launchpad/market-stream-hub.ts";

import { mayBeOwnCommitment } from "../app-home/own-trades.ts";
import { tabActivityHints } from "../home/activity-hints.ts";
import type { FreshnessHint } from "../home/feed-freshness.ts";
import { homeCoinKey } from "./home-model.ts";
import type { HomeListCoin } from "./use-home-rank.ts";

const MAX_REMEMBERED_ROWS = 128;
const ANNOUNCE_GAP_MS = 5_000;
const ANNOUNCE = { buy: "New buy", sell: "New sell", commit: "New presale commitment" };

export function useHomeSolid(coins: readonly HomeListCoin[], enabled: boolean) {
  const [cues, setCues] = useState<ReadonlyMap<string, SolidCue>>(() => new Map());
  const announcement = useRef<HTMLSpanElement>(null);
  const hidesOwn = useHidesOwn();
  const announce = useEffectEvent((key: string, cue: SolidCue) => {
    const row = coins.find((coin) => homeCoinKey(coin) === key);
    if (!row || !announcement.current) return false;
    const hidden = cue.trader !== undefined && hidesOwn(cue.trader);
    const amount = cue.amount && !hidden ? ` · ${cue.amount}` : "";
    announcement.current.replaceChildren(`${ANNOUNCE[cue.kind]} for ${row.symbol}${amount}`);
    return true;
  });
  const push = useRef<(key: string, cue: SolidCue, timestamp: number) => void>(null);
  const fromHint = useEffectEvent(({ trade, commitment }: FreshnessHint) => {
    if (commitment) {
      const row = coins.find((coin) => coin.presale_id === commitment.presaleId);
      if (row?.lifecycle !== "open" || "rankOnly" in row || coinKey(row.quote.type) !== coinKey(commitment.quoteType)) return;
      const amount = solidNativeAmount(commitment.quoteAtoms, row.quote.decimals, row.quote.symbol);
      const trader = mayBeOwnCommitment(commitment.presaleId) ? null : undefined;
      if (amount) push.current?.(homeCoinKey(row), { cursor: commitment.cursor, kind: "commit", amount, trader, fresh: true }, commitment.timestampMs);
      return;
    }
    if (!trade?.timestampMs || !trade.kind || !trade.quoteAtoms || !trade.quoteType) return;
    const row = coins.find((coin) => (trade.presaleId && coin.presale_id === trade.presaleId) ||
      (trade.coinType && coinKey(coin.coin_type) === coinKey(trade.coinType)));
    if (!row) return;
    // Curated pools use their swap stream. A rank-only launch can show its classified trade
    // as soon as the rank arrives, before the HTTP row supplies a launch ID.
    const usesPoolSwaps = "rankOnly" in row ? indexedPoolCoin(row.coin_type) !== undefined : row.launch_id === null;
    if (row.presale_id === null && usesPoolSwaps) return;
    const quote = createQuoteOf(trade.quoteType);
    const amount = solidNativeAmount(trade.quoteAtoms, quote?.decimals ?? null, quote?.symbol ?? "");
    if (amount) push.current?.(homeCoinKey(row), {
      cursor: trade.cursor, kind: trade.kind === "trade_buy" ? "buy" : "sell", amount, trader: trade.actor ?? null,
      fresh: true, large: solidLarge(trade.usd), venue: trade.venue,
    }, trade.timestampMs);
  });
  useEffect(() => {
    if (!enabled) return;
    const hints = tabActivityHints();
    let visibleSince = Date.now();
    let announcedAt = -Infinity;
    let timer: number | undefined;
    const pending = new Map<string, SolidCue>();
    const seen = new Map<string, SolidCue>();
    const clear = () => {
      if (timer !== undefined) window.cancelAnimationFrame(timer);
      timer = undefined;
      pending.clear();
      visibleSince = Date.now();
    };
    push.current = (key, cue, timestamp) => {
      if (document.hidden || !solidFresh(timestamp, Date.now(), visibleSince)) return;
      const current = pending.get(key);
      if (current && compareEventCursors(current.cursor, cue.cursor) >= 0) return;
      pending.set(key, { ...cue, receivedAt: performance.now() });
      if (timer !== undefined) return;
      timer = window.requestAnimationFrame(() => {
        const batch = [...pending];
        timer = undefined;
        pending.clear();
        const now = Date.now();
        const eligible = batch.filter(([key, item]) => {
          const prior = seen.get(key);
          return !prior || compareEventCursors(prior.cursor, item.cursor) < 0;
        });
        const featured = eligible.find(([, item]) => item.large) ?? eligible[0];
        if (featured && now - announcedAt >= ANNOUNCE_GAP_MS && announce(...featured)) announcedAt = now;
        for (const [row, item] of eligible) seen.set(row, item);
        for (const key of seen.keys()) {
          if (seen.size <= MAX_REMEMBERED_ROWS) break;
          seen.delete(key);
        }
        setCues((previous) => {
          const next = new Map(previous);
          for (const [row, item] of batch) {
            const prior = next.get(row);
            if (prior && compareEventCursors(prior.cursor, item.cursor) >= 0) continue;
            next.delete(row);
            next.set(row, item);
          }
          for (const key of next.keys()) {
            if (next.size <= MAX_REMEMBERED_ROWS) break;
            next.delete(key);
          }
          return next;
        });
      });
    };
    const stop = hints?.subscribeHints((hint) => fromHint(hint));
    const stopDemand = hints?.subscribe("home-solid", () => {}, () => false);
    document.addEventListener("visibilitychange", clear);
    return () => {
      clear();
      push.current = null;
      document.removeEventListener("visibilitychange", clear);
      stop?.();
      stopDemand?.();
    };
  }, [enabled]);

  const onTradeCue = !enabled ? undefined : (trade: MarketTradeCue) => {
    const row = coins.find((coin) => coinKey(coin.coin_type) === trade.coin_type);
    if (!row || !trade.quote_type || row.presale_id !== null) return;
    if ("rankOnly" in row) {
      if (trade.source !== "coin_swap") {
        // Older readers can only identify a rank entrant by its catalogued pool and quote.
        const pool = indexedPoolCoin(row.coin_type);
        if (!pool || !trade.pool_key || !pool.poolKeys.some((key) => key === trade.pool_key) ||
          coinKey(pool.quote.coinType) !== coinKey(trade.quote_type)) return;
      }
    } else if (row.launch_id !== null) return;
    const quote = createQuoteOf(trade.quote_type) ?? (trade.source === "coin_swap" ? coreCoin(trade.quote_type) : undefined);
    const amount = solidNativeAmount(trade.quote_atoms, quote?.decimals ?? null, quote?.symbol ?? "");
    if (!amount && trade.source !== "coin_swap") return;
    push.current?.(homeCoinKey(row), {
      cursor: trade.cursor, kind: trade.side, amount, trader: trade.actor ?? null, fresh: true,
      large: solidLarge(trade.usd), venue: trade.pool_key?.split(":")[0],
    }, trade.timestamp_ms);
  };
  return { cues, onTradeCue, announcement };
}
