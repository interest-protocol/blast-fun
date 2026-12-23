import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import { CopyAddress } from "../../CopyAddress.tsx";
import type { ReactNode } from "react";
import { CoinMark } from "../../CoinMark.tsx";
import { IntentLink } from "../../NavigationLink.tsx";
import { KitButtonLink } from "../../kit/KitButton.tsx";
import { creatorCapsHref, creatorCapsNotice, type CapCoin as Coin } from "./creator-caps.ts";
import styles from "./CreatorCaps.module.css";

export function CreatorCapsNotice({ callsign, coins, setup }: Readonly<{ callsign: string; coins: readonly Coin[]; setup?: boolean }>) {
  const first = coins[0];
  if (!first) return null;
  return <KitButtonLink size="lg" variant="text" start wrap href={creatorCapsHref(callsign)}>
    <CoinMark showInitial coin={{ key: first.launchId, symbol: first.symbol ?? undefined, iconUrl: first.iconUrl }} size={22} />
    {creatorCapsNotice(coins, setup)} · View claims
  </KitButtonLink>;
}

export function CreatorCapRow({ row, wallet, action }: Readonly<{ row: Coin; wallet: string | null; action: ReactNode }>) {
  const symbol = row.symbol || row.coin.split("::").at(-1) || "Coin";
  return <div className={styles.row}>
    <div className={styles.coin}>
      <CoinMark showInitial coin={{ key: row.launchId, coinType: row.coin, symbol, iconUrl: row.iconUrl }} size={40} />
      <span>
        <IntentLink href={coinPagePath(row.coin)}><b>{symbol}</b></IntentLink>
        <small>{wallet ? <CopyAddress inline value={wallet} copyLabel="Copy receiving wallet" /> : "Wallet required"}</small>
      </span>
    </div>
    {action}
  </div>;
}
