"use client";

import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { sameCoinType } from "#web/components/social/coins/pay-route.ts";
import { fetchTradeCoins } from "#web/components/social/coins/swap-client.ts";
import { encodeTradeAction } from "#web/components/social/coins/swap-model.ts";

import { suiCoinType, wishedPayment, wishLabel, type TradePart } from "./trade-wish.ts";

/** The coin as the website knows it. Null when that has another name than the button: its page shows which coin it is. */
async function readTradeCoin(coinType: string, symbol: string, signal: AbortSignal) {
  try {
    const { coins } = await fetchTradeCoins({ q: coinType, includeLaunch: true }, signal);
    const coin = coins.find(({ coin_type }) => sameCoinType(coin_type, coinType));
    return coin?.symbol.toLowerCase() === symbol.toLowerCase() ? coin : null;
  } catch {
    return null;
  }
}

/** Opens the website's own trade form, which quotes, confirms and signs. The coin's page when the form cannot open. */
export function TradeWish({ wish, latest, onOpen }: Readonly<{ wish: TradePart; latest: boolean; onOpen: () => void }>) {
  const run = useShellActions();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const reading = useRef<AbortController | null>(null);
  useEffect(() => () => reading.current?.abort(), []);
  const coinType = suiCoinType(wish.coin);
  if (!coinType) return null;

  async function open(type: string) {
    const { signal } = reading.current = new AbortController();
    setBusy(true);
    const coin = await readTradeCoin(type, wish.symbol, signal);
    // The button is gone: another chat, page or account. Nothing opens over it.
    if (signal.aborted) return;
    setBusy(false);
    onOpen();
    if (!coin || !run("openTrade", encodeTradeAction({ side: wish.side, coin, ...wishedPayment(wish) }))) router.push(coinPagePath(type));
  }

  return <KitButton aria-haspopup="dialog" block loading={busy} loadingLabel="Opening" onClick={() => void open(coinType)} size="lg" variant={latest ? "primary" : "default"} wrap>
    {wishLabel(wish)}
  </KitButton>;
}
