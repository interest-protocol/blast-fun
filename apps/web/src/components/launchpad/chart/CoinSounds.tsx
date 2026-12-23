"use client";

import { indexedPoolCoin } from "@blast/core/modules/social/portfolio/core-coins.ts";
import { useEffect, useEffectEvent } from "react";
import { useStore } from "zustand";
import { useFeel } from "#web/components/blast-feel/FeelProvider.tsx";
import { soundStatus } from "#web/components/blast-feel/sound-status.ts";
import { tabMarketStream, type MarketTrade } from "#web/components/launchpad/market-stream-hub.ts";
import { useOwnWallets } from "#web/components/social/app-home/use-own-wallets.ts";
import { useActiveWallet } from "#web/components/social/use-active-wallet.ts";
import { useCoinPriceCurrency } from "./CoinPriceCurrency.tsx";
import { heardSwap, heardTrade, type SoundPage } from "./coin-sound-trades.ts";

/**
 * The open coin's trades as sound (docs/social/audio.md). It reads the stream the screen already has, and does
 * nothing at all until the reader has turned sound on and the browser lets it play.
 */
export function CoinSounds({ coinType, poolKey, quoteDecimals }: Pick<SoundPage, "poolKey" | "quoteDecimals"> & Readonly<{ coinType: string | null }>) {
  const { soundEnabled, follow } = useFeel();
  const ready = useStore(soundStatus, ({ state, loaded }) => state === "ready" && loaded.includes("trades"));
  const { wallet } = useActiveWallet(soundEnabled);
  const linked = useOwnWallets();
  const rate = useCoinPriceCurrency()?.rate ?? null;
  const page = useEffectEvent((coinType: string): SoundPage => ({
    coinType, poolKey, quoteDecimals, rate, own: wallet?.address ? new Set([...linked, wallet.address]) : linked,
  }));
  useEffect(() => {
    const hub = soundEnabled && ready ? tabMarketStream() : null;
    if (!hub || !coinType) return;
    const read = (frame: MarketTrade) => heardTrade(frame, page(coinType), Date.now());
    return follow({
      screen: (hear) => {
        const stop = hub.observe(coinType, { live: () => undefined, trade: (frame) => hear(read(frame)) });
        // A coin that trades in many pools: the chart streams one or two, the coin's own tape has them all.
        const elsewhere = indexedPoolCoin(coinType) ? hub.subscribe({
          pools: [], swapCoin: coinType, expected: null,
          listener: { state: () => undefined, coinTape: (_swaps, swap) => { if (swap) hear(heardSwap(swap, page(coinType), Date.now())); } },
        }) : null;
        return () => {
          stop();
          elsewhere?.stop();
        };
      },
      hidden: (hear) => hub.keepWhileHidden(coinType, (frame) => hear(read(frame))),
    });
  }, [coinType, follow, ready, soundEnabled]);
  return null;
}
