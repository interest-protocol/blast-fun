"use client";

import { CoinMark } from "#web/components/blast-ui/CoinMark.tsx";
import type { WalletCoinView } from "./coin-model";
import styles from "./coins.module.css";
import { fullName } from "./swap-model";

/** `showName={false}` keeps the full-size mark but shows the symbol alone (a pay field: "SUI", never "SUI Sui"). */
export function CoinIdentity({ coin, showInitial, compact = false, showName = !compact }: Readonly<{ coin: Pick<WalletCoinView, "key" | "iconUrl" | "round" | "symbol" | "name"> & Partial<Pick<WalletCoinView, "coinType">>; showInitial?: boolean; compact?: boolean; showName?: boolean }>) {
  return <span className={styles.identity}>
    <CoinMark showInitial={showInitial} coin={coin} size={compact ? 22 : 28} />
    <span className={styles.identityText}><b>{coin.symbol}</b>{showName && fullName(coin) !== coin.symbol ? <span>{fullName(coin)}</span> : null}</span>
  </span>;
}
