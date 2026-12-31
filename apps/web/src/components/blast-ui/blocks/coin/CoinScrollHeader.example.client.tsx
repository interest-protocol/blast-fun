"use client";

import { CoinHeadline, CoinScrollHeader } from "./CoinScrollHeader.tsx";
import styles from "./bonding-coin.module.css";

/** The small header as it stands over an open table. */
export function SmallCoinHeader({ delayed = false }: Readonly<{ delayed?: boolean }>) {
  return <div className={styles.page} data-coin-page="" data-coin-table="open">
    <CoinScrollHeader coin={{ key: "quark", iconUrl: null, symbol: "QUARK" }} phone>{(back) => <>
      <div>{back}</div>
      <CoinHeadline delayed={delayed}><strong>$4.65M</strong><span className={styles.priceChange} data-direction="up">+0.35% <span>24h</span></span></CoinHeadline>
    </>}</CoinScrollHeader>
  </div>;
}
