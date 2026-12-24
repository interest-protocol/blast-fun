"use client";

import { shortCoinType } from "@blast/core/lib/format.ts";

import { CoinMark } from "./CoinMark.tsx";
import styles from "./CoinLine.module.css";
import { AlertCircleIcon } from "./Icons.tsx";
import { BoardAction } from "./kit/BoardAction.tsx";
import { CopyControl } from "./kit/CopyControl.tsx";
import { VerifiedMark } from "./kit/Tag.tsx";
import { SkeletonBox, SkeletonText } from "./Skeleton.tsx";
import { useToast } from "./Toasts.tsx";

export type CoinLineProps = Readonly<{
  coin: Readonly<{ coinType: string; symbol: string; name: string; iconUrl: string | null }>;
  /** Who is behind it: the check, or for a coin without one why its ticker cannot be trusted. */
  marks: Readonly<{ verified: boolean; community: boolean; warning?: string }>;
  presale?: boolean;
  /** Before the name: why it cannot be picked, or what picking it does. */
  note?: string | null;
  /** In a list of plain rows the ticker presses, and its area covers the row. A listbox option takes the press itself, so its copy is no tab stop. */
  press?: Readonly<{ label: string; current: boolean; onPress: () => void }>;
}>;

/**
 * A coin in any list to pick from, one shape for all: its ticker with the check and the copy, and its name under it.
 * A coin whose ticker looks like a listed one's says "Unverified" before its name; its address shows on the copy's hover and once copied.
 */
export function CoinLine({ coin, marks, presale = false, note, press }: CoinLineProps) {
  const { coinType, symbol, name } = coin;
  const copied = useCopiedCoin();
  return <span className={styles.line}>
    <CoinMark coin={{ ...coin, key: coinType }} lazy size={28} />
    <span className={styles.text}>
      <b>
        {press ? <BoardAction aria-current={press.current || undefined} aria-label={press.label} className={styles.open} onClick={press.onPress} surface="plain" title={marks.warning ?? name}>{symbol}</BoardAction>
          : <span className={styles.cut} title={symbol}>{symbol}</span>}
        {marks.verified ? <VerifiedMark community={marks.community} /> : null}
        <CopyControl aria-label={`Copy ${symbol} address ${shortCoinType(coinType)}`} className={styles.copy} onCopied={() => copied(coin)} size="row" tabIndex={press ? undefined : -1} value={coinType} />
        {presale ? <PresaleBadge /> : null}
      </b>
      <span className={styles.cut} title={name}>
        {marks.warning ? <><Unverified why={marks.warning} /> · </> : null}
        {note ? `${note} · ` : null}{name}
      </span>
    </span>
  </span>;
}

/** Beside a coin wherever it is picked, when its ticker is no proof of what it is. */
export const Unverified = ({ why }: Readonly<{ why: string }>) =>
  <span className={styles.unverified} title={why}><AlertCircleIcon strokeWidth={2.2} />Unverified</span>;

/** The coin is still in its presale. */
export const PresaleBadge = () => <em className={styles.badge}>Presale</em>;

/** The same two lines while the list loads. */
export function CoinLinePending() {
  return <span className={styles.line}>
    <SkeletonBox className={styles.mark} />
    <span className={styles.text}>
      <b><SkeletonText>COIN</SkeletonText></b>
      <span><SkeletonText>Coin name</SkeletonText></span>
    </span>
  </span>;
}

/** Says which coin was copied: two coins can share a ticker, and a phone has no hover to tell them apart. */
export function useCopiedCoin() {
  const toast = useToast();
  return ({ symbol, coinType }: Pick<CoinLineProps["coin"], "symbol" | "coinType">) => toast(`Copied ${symbol} address`, { sub: shortCoinType(coinType) });
}
