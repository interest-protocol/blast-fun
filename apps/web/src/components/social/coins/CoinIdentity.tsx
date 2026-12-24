"use client";

import type { ReactNode } from "react";

import { coinMarks } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { CoinMark } from "#web/components/blast-ui/CoinMark.tsx";
import { CoinVerifiedMark } from "#web/components/blast-ui/CoinVerifiedMark.tsx";
import type { WalletCoinView } from "./coin-model";
import styles from "./coins.module.css";
import { fullName } from "./swap-model";

/** The check after a wallet coin's name, with the space before it: our coin list's, or the one the wallet read sent. */
export function WalletCoinCheck({ coin }: Readonly<{ coin: Pick<WalletCoinView, "coinType" | "verifiedTeam"> }>) {
  const marks = coinMarks(coin.coinType, coin.verifiedTeam);
  return marks.verified || marks.verifiedCommunity ? <> <CoinVerifiedMark community={marks.verifiedCommunity} size="sm" /></> : null;
}

/** `showName={false}` keeps the full-size mark but shows the symbol alone (a pay field: "SUI", never "SUI Sui"). */
export function CoinIdentity({ coin, children, showInitial, compact = false, showName = !compact }: Readonly<{ coin: Pick<WalletCoinView, "key" | "iconUrl" | "round" | "symbol" | "name"> & Partial<Pick<WalletCoinView, "coinType">>; children?: ReactNode; showInitial?: boolean; compact?: boolean; showName?: boolean }>) {
  return <span className={styles.identity}>
    <CoinMark showInitial={showInitial} coin={coin} size={compact ? 22 : 28} />
    <span className={styles.identityText}><b>{coin.symbol}{children}</b>{showName && fullName(coin) !== coin.symbol ? <span>{fullName(coin)}</span> : null}</span>
  </span>;
}
