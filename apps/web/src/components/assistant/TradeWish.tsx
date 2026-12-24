"use client";

import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { fetchTradeCoins } from "#web/components/social/coins/swap-client.ts";
import { encodeTradeAction } from "#web/components/social/coins/swap-model.ts";

import styles from "./Answer.module.css";
import { suiCoinType, wishedPayment, wishLabel, type TradePart } from "./trade-wish.ts";

async function readTradeCoin(coinType: string) {
  try {
    const { coins } = await fetchTradeCoins({ q: coinType, includeLaunch: true });
    return coins.find((coin) => coin.coin_type === coinType) ?? null;
  } catch {
    return null;
  }
}

/** Opens the website's own trade form, which quotes, confirms and signs. The coin's page when the form cannot open. */
export function TradeWish({ wish, latest, onOpen }: Readonly<{ wish: TradePart; latest: boolean; onOpen: () => void }>) {
  const run = useShellActions();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const coinType = suiCoinType(wish.coin);
  if (!coinType) return null;

  async function open(type: string) {
    setBusy(true);
    const coin = await readTradeCoin(type);
    setBusy(false);
    onOpen();
    if (!coin || !run("openTrade", encodeTradeAction({ side: wish.side, coin, ...wishedPayment(wish) }))) router.push(coinPagePath(type));
  }

  return <KitButton aria-haspopup="dialog" block className={styles.trade} loading={busy} loadingLabel="Opening" onClick={() => void open(coinType)} size="lg" variant={latest ? "primary" : "default"}>
    {wishLabel(wish)}
  </KitButton>;
}
