import { BoardAction } from "#web/components/blast-ui/kit/BoardAction.tsx";
import clsx from "clsx";
import type { MouseEvent } from "react";

import { BoltIcon } from "../../Icons.tsx";
import { LiveRollText } from "../../kit/LiveRollText.tsx";
import styles from "./CoinActivity.module.css";
import { LAST_TRADE_WORDS } from "./card-figures.ts";

export type CoinActivityView = Readonly<{
  volume: Readonly<{ window: string; text: string | null; label: string; partial?: boolean; followed?: true }>;
  /** `zero`: a complete count of nothing. The card's own Vol 5m cell draws it; the inline chip skips it. */
  recentVolume?: Readonly<{ text: string; label: string; zero?: true }>;
  liquidity?: Readonly<{ text: string; label: string }>;
  /** The window's total trades: curve trades plus Cetus and Bluefin swaps. */
  trades?: Readonly<{ text: string; label: string }>;
  flow?: Readonly<{ bought: string | null; sold: string | null }>;
  largest?: string;
  tradeSides?: Readonly<{ buys: string; sells: string; label: string }>;
  /**
   * Nobody traded it for a day: its last real trade, in the empty volume's place, so a quiet coin still says when
   * somebody was here. `usd` is null when only the time is known.
   */
  lastTrade?: Readonly<{ side: "buy" | "sell" | null; usd: string | null; age: string; label: string }>;
  /** Nobody has ever traded it (a lifetime fact, `neverTraded`): the volume line becomes the First buy cue. */
  firstBuy?: boolean;
}>;

/** The inline 5m chip. A complete count of nothing draws nothing here: a zero chip on every quiet
 * row is the noise trader-arcade BULL-1 removes. The card's own labelled Vol 5m cell still shows $0. */
export function RecentVolume({ volume }: Readonly<{ volume: NonNullable<CoinActivityView["recentVolume"]> }>) {
  if (volume.zero) return null;
  return <span className={styles.recentVolume} title={volume.label}>
    <span aria-hidden="true">5m <LiveRollText text={volume.text} /></span>
    <span className="vh">{volume.label}</span>
  </span>;
}

/**
 * "Buy $12 3d": a quiet coin's last trade, its side in the trade colours, for a place that says it aloud itself.
 */
export function LastTrade({ trade }: Readonly<{ trade: NonNullable<CoinActivityView["lastTrade"]> }>) {
  const word = LAST_TRADE_WORDS[trade.side ?? "unknown"];
  const text = [word, trade.usd].filter(Boolean).join(" ");
  return <span className={styles.lastTrade}><span data-side={trade.side ?? undefined}>{text}</span>{" "}{trade.age}</span>;
}

/** What pressing `First buy` does: the card's own ⚡ press, with its spoken name. */
export type FirstBuyPress = Readonly<{
  label: string;
  onPress: (event: MouseEvent<HTMLButtonElement>) => void;
  /** The press sends a buy; a presale's opens its sheet. */
  signs: boolean;
  /** This coin's buy is on its way. */
  busy: boolean;
}>;

/**
 * The `First buy` cue for a coin nobody has ever traded: the ⚡ and the words, in the bolt's pink.
 * With `press` it is a real opener: the same press as the card's ⚡, so it buys, or opens Quick
 * Buy when the amount is not set or not affordable, exactly as the ⚡ does. Its hit area is 44 px
 * tall. Without `press` (no ⚡ on this surface) it is the words alone.
 */
export function FirstBuyCue({ press, className }: Readonly<{ press?: FirstBuyPress; className?: string }>) {
  if (!press) return <span className={clsx(styles.firstBuy, className)}>First buy</span>;
  return <BoardAction surface="firstBuy" data-cursor={press.signs ? "buy" : undefined} aria-busy={press.busy || undefined} aria-label={press.label} title={press.label} className={clsx(styles.firstBuy, className)} onClick={press.onPress}>
    <BoltIcon size={10} />First buy
  </BoardAction>;
}
