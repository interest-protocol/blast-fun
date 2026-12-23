import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import { CopyAddress } from "../../CopyAddress.tsx";
import type { ReactNode } from "react";
import { CoinMark } from "../../CoinMark.tsx";
import { IntentLink } from "../../NavigationLink.tsx";
import type { CapCoin as Coin } from "./creator-caps.ts";
import styles from "./CreatorCaps.module.css";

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
