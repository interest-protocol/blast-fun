"use client";

import { indexedPoolCoin } from "@blast/core/modules/social/portfolio/core-coins.ts";
import { useEffect, useEffectEvent } from "react";
import { useStore } from "zustand";
import { useFeel } from "#web/components/blast-feel/FeelProvider.tsx";
import { soundStatus } from "#web/components/blast-feel/sound-status.ts";
import { tabMarketStream } from "#web/components/launchpad/market-stream-hub.ts";
import { useOwnWallets } from "#web/components/social/app-home/use-own-wallets.ts";
import { useActiveWallet } from "#web/components/social/use-active-wallet.ts";
import { useCoinPriceCurrency } from "./CoinPriceCurrency.tsx";
import { heardSwap, heardTrade, type SoundPage } from "./coin-sound-trades.ts";

/**
 * The open coin's trades as sound (docs/social/audio.md). It reads the stream the screen already has, and does
 * nothing at all until the reader has turned sound on and the browser lets it play.
 */
export function CoinSounds({ coinType, poolKey, quoteDecimals }: Pick<SoundPage, "coinType" | "poolKey" | "quoteDecimals">) {
  const { soundEnabled, follow } = useFeel();
  const ready = useStore(soundStatus, ({ state, loaded }) => state === "ready" && loaded.includes("trades"));
  const { wallet } = useActiveWallet(soundEnabled);
  const linked = useOwnWallets();
  const rate = useCoinPriceCurrency()?.rate ?? null;
  const page = useEffectEvent((): SoundPage => ({
    coinType, poolKey, quoteDecimals, rate, own: wallet ? new Set([...linked, wallet.address]) : linked,
  }));
  useEffect(() => {
    const hub = soundEnabled && ready ? tabMarketStream() : null;
    if (!hub) return;
    return follow({
      coinType, hub,
      read: (frame) => heardTrade(frame, page(), Date.now()),
      readElsewhere: indexedPoolCoin(coinType) ? (swap) => heardSwap(swap, page(), Date.now()) : null,
    });
  }, [coinType, follow, ready, soundEnabled]);
  return null;
}
