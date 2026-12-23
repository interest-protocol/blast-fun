"use client";

import { exactAtoms, exactDecimal, exactText, multiplyExact } from "@blast/core/web/exact-amount.ts";
import { useEffect, useEffectEvent } from "react";
import { useStore } from "zustand";
import { useFeel } from "#web/components/blast-feel/FeelProvider.tsx";
import { soundStatus } from "#web/components/blast-feel/sound-status.ts";
import type { HeardTrade } from "#web/components/blast-feel/trade-sound.ts";
import { solidFresh } from "#web/components/launchpad/activity/solid-event.ts";
import { tabMarketStream, type MarketTrade } from "#web/components/launchpad/market-stream-hub.ts";
import { useActiveWallet } from "#web/components/social/use-active-wallet.ts";
import { useCoinPriceCurrency } from "./CoinPriceCurrency.tsx";
import { recordedTradeUsd } from "./last-trade-usd.ts";

/**
 * The open coin's trades as sound (docs/social/audio.md). It reads the stream the screen already has, and does
 * nothing at all until the reader has turned sound on and the browser lets it play.
 */
export function CoinSounds({ coinType, poolKey, quoteDecimals }: Readonly<{
  coinType: string;
  /** The pool the page's quote rate prices, for a trade that came without its own dollar value. */
  poolKey: string | null;
  quoteDecimals: number | null;
}>) {
  const { soundEnabled, follow } = useFeel();
  const ready = useStore(soundStatus, (status) => status === "ready");
  const { wallet } = useActiveWallet(soundEnabled);
  const rate = useCoinPriceCurrency()?.rate ?? null;
  const tradeUsd = ({ trade, poolKey: pool }: MarketTrade) => {
    const recorded = recordedTradeUsd(trade.volumeUsd);
    if (recorded) return Number(recorded);
    const paid = pool === poolKey ? exactAtoms(trade.quoteAmount, quoteDecimals) : null;
    const price = exactDecimal(rate);
    return paid && price ? Number(exactText(multiplyExact(paid, price))) : null;
  };
  const read = useEffectEvent((frame: MarketTrade): HeardTrade | null => {
    const { trade, historical, unseen, poolKey: pool } = frame;
    // A replayed trade already happened: a reconnect never plays it. The reader's own sounds with its result instead.
    if ((historical && !unseen) || !solidFresh(trade.timestampMs, Date.now()) || trade.kind === "opening_round_fill") return null;
    if (trade.trader !== null && trade.trader === wallet?.address) return null;
    return { coin: coinType, pool, side: trade.side, usd: tradeUsd(frame), price: Number(trade.price) || null };
  });
  useEffect(() => {
    const hub = soundEnabled && ready ? tabMarketStream() : null;
    return hub ? follow({ coinType, hub, read: (frame) => read(frame) }) : undefined;
  }, [coinType, follow, ready, soundEnabled]);
  return null;
}
