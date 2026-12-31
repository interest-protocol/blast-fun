"use client";

import clsx from "clsx";
import type { ReactNode } from "react";

import { EmptyState } from "../../../EmptyState.tsx";
import { HideRightIcon } from "../../../Icons.tsx";
import { AvatarBall } from "../../../kit/AvatarBall.tsx";
import type { DeltaDir } from "../../../kit/Delta.tsx";
import { HoverTip } from "../../../kit/HoverTip.tsx";
import { IconButton } from "../../../kit/IconButton.tsx";
import { KitButton, KitButtonLink } from "../../../kit/KitButton.tsx";
import { SkeletonRows } from "../../../kit/KitSkeleton.tsx";
import { Seg } from "../../../kit/Seg.tsx";
import { Tile } from "../../../kit/Tile.tsx";
import { IntentLink } from "../../../NavigationLink.tsx";
import { Ticker } from "../../../Ticker.tsx";
import { RankMotion } from "../RankMotion.tsx";
import { TradeLine, type TradeLineModel } from "../TradeLine.tsx";
import { whileRead } from "../while-read.ts";
import styles from "./SidePanels.module.css";

type SideCoinFace = Readonly<{ symbol: string; logo?: string | null; toneKey?: string; href?: string }>;

/** A coin the viewer holds. Every figure is already written. */
export type SideCoin = SideCoinFace & Readonly<{
  key: string;
  value: string;
  /** What the viewer is up or down on it ("$14.10", no sign); null while its cost is unknown. */
  gain: Readonly<{ amount: string; dir: DeltaDir }> | null;
}>;

/** A trader worth following. */
export type SideTrader = Readonly<{
  key: string;
  name: string;
  src?: string | null;
  href: string;
  /** What they made in the last seven days ("$1.2K", no sign). */
  profit: string;
  /** The follow button; it can come a moment later, and its room is kept. */
  follow: ReactNode;
}>;

export type SidePanelsProps = Readonly<{
  /** Your coins, highest value first. Left out for a visitor, and the Live panel takes the whole side. */
  coins?: Readonly<{
    /** Null while they load. */
    rows: readonly SideCoin[] | null;
    /** The read failed and there is nothing to show. The card keeps its place, so Live never jumps up and back. */
    failed?: boolean;
    /** What they are worth together. */
    total: string | null;
    /** Why the total is not the whole of it ("Some assets are unpriced."), behind its star. */
    note?: string | null;
    /** Coins held but not listed here. */
    more: number;
    onMore: () => void;
  }>;
  /** Everyone's trades as they land. Left out where the page itself lists them. */
  trades?: Readonly<{
    /** Null while they load. */
    rows: readonly TradeLineModel[] | null;
    following: boolean;
    onFollowing: (following: boolean) => void;
    /** The read failed and there is nothing to show. */
    onRetry?: () => void;
    /** The list stays as it is while the reader is on it. */
    onHold: (held: boolean) => void;
  }>;
  /** Who did best this week, each with a Follow button. Left out while no server says so. */
  traders?: Readonly<{
    /** Null while they load. */
    rows: readonly SideTrader[] | null;
    /** The whole ranking. */
    allHref: string;
  }>;
  onHide: () => void;
}>;

const SIGN = { up: "+", down: "\u2212", flat: "" } as const;

function Head({ title, children, onHide }: Readonly<{ title: ReactNode; children?: ReactNode; onHide?: () => void }>) {
  return <div className={styles.head}>
    <h3 className={styles.title}>{title}</h3>
    {children}
    {onHide && <IconButton aria-label="Hide side panels" className={styles.hide} onClick={onHide} size="xs" tone="muted"><HideRightIcon size={16} /></IconButton>}
  </div>;
}

function YourTotal({ total, note }: Readonly<{ total: string; note?: string | null }>) {
  const figure = <span className={clsx("num", styles.total)}>{total}{note ? <><span aria-hidden="true">*</span><span className="vh"> {note}</span></> : null}</span>;
  return note ? <HoverTip say={note}>{figure}</HoverTip> : figure;
}

function YourCoins({ rows, failed, total, note, more, onMore, onHide }: NonNullable<SidePanelsProps["coins"]> & Pick<SidePanelsProps, "onHide">) {
  return <section aria-label="Your coins" className={clsx(styles.card, styles.yours)}>
    <Head onHide={onHide} title="Your coins">{total !== null && rows?.length ? <YourTotal note={note} total={total} /> : null}</Head>
    {rows === null ? <SkeletonRows count={3} label="Your coins" /> : rows.length ? <ul className={styles.coins}>
      {rows.map((coin) => <li className={styles.coin} key={coin.key}>
        <Tile decorative size="sm" src={coin.logo} symbol={coin.symbol} toneKey={coin.toneKey} />
        <IntentLink aria-label={`${coin.symbol}, ${coin.value}${coin.gain ? `, ${coin.gain.dir} ${coin.gain.amount}` : ""}`} className={styles.open} href={coin.href ?? "/"}>
          <b className={styles.symbol} dir="auto"><Ticker bare symbol={coin.symbol} /></b>
        </IntentLink>
        <span aria-hidden="true" className={clsx("num", styles.worth)}>
          <b>{coin.value}</b>
          {coin.gain && <span data-dir={coin.gain.dir}>{SIGN[coin.gain.dir]}{coin.gain.amount}</span>}
        </span>
      </li>)}
    </ul> : <p className={styles.none} data-failed={failed || undefined}>{failed ? "Your coins did not load" : "Coins you buy show here"}</p>}
    {more > 0 && <KitButton className={styles.more} onClick={onMore} size="sm" variant="text">See {more} more</KitButton>}
  </section>;
}

function LiveTrades({ rows, following, onFollowing, onRetry, onHold, onHide }: NonNullable<SidePanelsProps["trades"]> & Readonly<{ onHide?: () => void }>) {
  return <section aria-label="Live trades" className={clsx(styles.card, styles.live)}>
    <Head onHide={onHide} title={<>Live<i aria-hidden="true" className={styles.dot} /></>}>
      <Seg aria-label="Trades by" items={[{ value: "all", label: "All" }, { value: "following", label: "Following" }]}
        onValueChange={(value) => onFollowing(value === "following")} size="sm" tight value={following ? "following" : "all"} />
    </Head>
    {rows === null && !onRetry ? <SkeletonRows count={6} label="Live trades" />
      : rows?.length ? <div className={styles.scroll} {...whileRead(onHold)}>
        <RankMotion as="ul" className={styles.trades} group={following ? "following" : "all"} order={rows.map(({ id }) => id).join()}>
          {rows.map((trade) => <li data-list-row={trade.id} key={trade.id}><TradeLine trade={trade} variant="side" /></li>)}
        </RankMotion>
      </div>
      : onRetry ? <EmptyState action={<KitButton onClick={onRetry} size="sm">Retry</KitButton>} compact role="alert" title="Trades did not load" />
      : <EmptyState compact title={following ? "No trades yet from who you follow" : "No trades yet"} />}
  </section>;
}

function TradersToFollow({ rows, allHref, onHide }: NonNullable<SidePanelsProps["traders"]> & Readonly<{ onHide?: () => void }>) {
  return <section aria-label="Traders to follow" className={clsx(styles.card, styles.traders)}>
    <Head onHide={onHide} title="Traders to follow"><span className={styles.total}>7d</span></Head>
    {rows === null ? <SkeletonRows count={5} label="Traders to follow" /> : <ul className={styles.coins}>
      {rows.map(({ key, name, src, href, profit, follow }) => <li className={clsx(styles.coin, styles.trader)} key={key}>
        <AvatarBall decorative name={name} size="sm" src={src} toneKey={key} />
        <IntentLink aria-label={`${name}, up ${profit} in 7 days`} className={styles.open} href={href}>
          <b className={styles.symbol} dir="auto">{name}</b>
          <span className={clsx("num", styles.profit)}>+{profit}</span>
        </IntentLink>
        <span className={styles.follow}>{follow}</span>
      </li>)}
    </ul>}
    <KitButtonLink className={styles.more} href={allHref} size="sm" variant="text">See the full ranking</KitButtonLink>
  </section>;
}

/**
 * Home's right side on a wide screen: what you hold and what it made you, above the trades of everyone as they land, or
 * above the traders to follow. One press hides it all and the lists take the room back.
 */
export function SidePanels({ coins, trades, traders, onHide }: SidePanelsProps) {
  if (!coins && !trades && !traders) return null;
  const under = coins ? undefined : onHide;
  return <aside aria-label={`Your coins and ${trades ? "live trades" : "traders to follow"}`} className={styles.side}>
    {coins && <YourCoins {...coins} onHide={onHide} />}
    {trades && <LiveTrades {...trades} onHide={under} />}
    {traders && <TradersToFollow {...traders} onHide={under} />}
  </aside>;
}
