"use client";

import clsx from "clsx";
import actionStyles from "../../../kit/BoardAction.module.css";
import { BoardAction } from "#web/components/blast-ui/kit/BoardAction.tsx";
import { RouteLink as Link } from "../../../NavigationLink.tsx";
import { Unverified } from "../../../CoinLine.tsx";
import { CoinPostQuantumMark } from "../../../CoinPostQuantumMark.tsx";
import type { SocialTradeCoin } from "@blast/core/web/contracts/trades.ts";
import type { MouseEvent, ReactNode } from "react";
import type { OpeningCoin } from "../../../opening-coin.ts";

import { Delta, type Move } from "../../../kit/Delta.tsx";
import { Sparkline } from "../../../kit/Sparkline.tsx";
import { hasSpark } from "../../../kit/sparkline-data.ts";
import { VerifiedMark } from "../../../kit/Tag.tsx";
import { Tile, type TileTone } from "../../../kit/Tile.tsx";
import styles from "./HotCoins.module.css";

/** One card in the strip: the coin as Home already knows it, plus its line and figure. */
export type HotCoinCard = Readonly<{
  /** Stable across reads (the coin type). */
  key: string;
  /** Where the card goes. A picker leaves it out and takes `onChoose` instead. */
  href?: string;
  name: string;
  symbol: string;
  logo?: string | null;
  toneKey?: string;
  tone?: TileTone;
  /** Where the coin is in its life, when the card knows. */
  kind?: OpeningCoin["kind"];
  /** The team verified the coin with Blast: the card draws the check a row would. */
  verified?: boolean;
  /** Why its ticker cannot be trusted, as a picker row says it. */
  warning?: string;
  postQuantum?: string;
  /** This coin is already on the picker's side, as a row marks it. */
  current?: boolean;
  /** The coin's move over the change's window, oldest first; two or more draw a line. */
  spark?: readonly number[];
  /** The line's colour, so it never disagrees with the change beside it. */
  sparkTrend?: "up" | "down" | "flat";
  /** The card's figure: market cap, already formatted. */
  value: string | null;
  change: Move | null;
  /** The coin as a Buy names it, for the row Recent keeps of it. */
  trade?: SocialTradeCoin;
  /** The whole card read out ("Snowball, SNOW, market cap $52.1K, up 8.1% today"). */
  label: string;
}>;

/** Search draws the cards as the listbox's own first options, so the arrow keys and Enter reach them. */
export type HotCoinsOption = Readonly<{
  /** The option id of the card at `index`, as the panel numbers its rows. */
  idOf: (index: number) => string;
  /** The id the strip's heading carries, so the group of options is named by it. */
  headingId: string;
  /** Which card is lit, counting from 0; -1 for none. */
  active: number;
  onActive: (index: number) => void;
}>;

export type HotCoinsProps = Readonly<{
  coins: readonly HotCoinCard[];
  loading?: boolean;
  /** A card with an `href` was opened: remember it and close, as a result row does. The link navigates on its own. */
  onOpen?: (coin: HotCoinCard, event: MouseEvent<HTMLAnchorElement>) => void;
  /** A card without an `href` was pressed: the picker takes the coin. */
  onChoose?: (coin: HotCoinCard) => void;
  /** The strip's heading and accessible name. */
  title?: string;
  option?: HotCoinsOption;
}>;

/**
 * What is moving right now, across the top of Search and the swap picker: a row of cards a
 * trader can read at a glance — artwork, name over its ticker, the coin's line, then its
 * market cap and move. Each card opens the coin, or hands it to the picker.
 *
 * The cards stand in for the Trending rows, so in Search they are the listbox's first options
 * (`option`) rather than a strip beside it: the arrow keys walk them and Enter opens the lit
 * one, exactly as they did when Trending was a list. The picker has no listbox and passes none.
 */
export function HotCoins({ coins, loading, onOpen, onChoose, title = "Hot", option }: HotCoinsProps) {
  if (coins.length === 0) return loading ? (
    <div aria-hidden="true" className={clsx(styles.strip, "k-sk-list")}>
      <div className={clsx(styles.heading, "k-sk-visual")}>{title}</div>
      <div className={clsx(styles.rail, "k-sk-visual")} inert>
        {[0, 1, 2, 3, 4].map((index) => (
          <div className={actionStyles.card} key={index}>
            <span className={styles.identity}>
              <span className={clsx("k-sk", styles.mark)} />
              <span className="k-sk k-sk-fig" />
            </span>
            <span className={styles.plot} />
            <span className={styles.figures}><span className="k-sk k-sk-l1" /></span>
          </div>
        ))}
      </div>
    </div>
  ) : null;
  const rail = (
    <div className={styles.rail}>
      {coins.map((coin, index) => (
        <Card coin={coin} index={index} key={coin.key} onChoose={onChoose} onOpen={onOpen} option={option}>
          <span className={styles.identity}>
            <Tile decorative size="sm" src={coin.logo} symbol={coin.symbol} tone={coin.tone} toneKey={coin.toneKey ?? coin.key} />
            <span className={styles.names}>
              <b className={clsx("coinNamed", styles.name)}>
                <span className="nm">{coin.name}</span>
                {coin.verified ? <VerifiedMark labelled={false} size="s" tip /> : null}
                {coin.postQuantum ? <CoinPostQuantumMark size="sm" decorative /> : null}
              </b>
              {/* A card has no room for both, and the ticker is the part not to trust. */}
              <span className={styles.ticker}>{coin.warning ? <Unverified why={coin.warning} /> : `$${coin.symbol}`}</span>
            </span>
          </span>
          <span className={styles.plot}>
            {hasSpark(coin.spark) ? <Sparkline form="card-body" trend={coin.sparkTrend} values={coin.spark} /> : null}
          </span>
          <span className={styles.figures}>
            <span className={clsx("num", styles.value)}>{coin.value ?? ""}</span>
            {coin.change ? <Delta dir={coin.change.dir} period={coin.change.period} text={coin.change.text} /> : null}
          </span>
        </Card>
      ))}
    </div>
  );
  // Inside a listbox the strip is a group of options; on its own it is a labelled section.
  return option
    ? <div aria-labelledby={option.headingId} className={styles.strip} role="group">
        <div className={styles.heading} id={option.headingId}>{title}</div>
        {rail}
      </div>
    : <section aria-label={`${title} coins`} className={styles.strip}>
        <h3 className={styles.heading}>{title}</h3>
        {rail}
      </section>;
}

/** The card itself: a link where it opens a coin, a button where a picker takes it. */
function Card({ coin, index, onOpen, onChoose, option, children }: Readonly<{
  coin: HotCoinCard;
  index: number;
  onOpen?: HotCoinsProps["onOpen"];
  onChoose?: HotCoinsProps["onChoose"];
  option?: HotCoinsOption;
  children: ReactNode;
}>) {
  const href = coin.href;
  const lit = option !== undefined && option.active === index;
  const asOption = option
    ? {
        "aria-selected": lit,
        id: option.idOf(index),
        onPointerMove: () => { if (!lit) option.onActive(index); },
        ref: (node: HTMLElement | null) => { if (lit) node?.scrollIntoView?.({ block: "nearest", inline: "nearest" }); },
        role: "option",
        tabIndex: -1,
      }
    : {};
  return href === undefined
    ? <BoardAction surface="hotCoin" aria-current={coin.current} aria-label={coin.label} onClick={() => onChoose?.(coin)} {...asOption}>{children}</BoardAction>
    : <Link destinationCoin={{ ...coin, logo: coin.logo ?? null, address: coin.toneKey, marketCap: coin.value }} aria-label={coin.label} className={actionStyles.card} href={href} onClick={(event) => onOpen?.(coin, event)} {...asOption}>{children}</Link>;
}
