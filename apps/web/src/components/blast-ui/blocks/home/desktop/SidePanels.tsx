"use client";

import clsx from "clsx";
import type { ReactNode } from "react";

import { EmptyState } from "../../../EmptyState.tsx";
import { HideRightIcon } from "../../../Icons.tsx";
import { AvatarBall } from "../../../kit/AvatarBall.tsx";
import type { DeltaDir } from "../../../kit/Delta.tsx";
import { HoverTip } from "../../../kit/HoverTip.tsx";
import { IconButton } from "../../../kit/IconButton.tsx";
import { KitButton } from "../../../kit/KitButton.tsx";
import { SkeletonRows } from "../../../kit/KitSkeleton.tsx";
import { Seg } from "../../../kit/Seg.tsx";
import { Tile } from "../../../kit/Tile.tsx";
import { IntentLink } from "../../../NavigationLink.tsx";
import { Ticker } from "../../../Ticker.tsx";
import { RankMotion } from "../RankMotion.tsx";
import styles from "./SidePanels.module.css";

type SideCoinFace = Readonly<{ symbol: string; logo?: string | null; toneKey?: string; href?: string }>;

/** A coin the viewer holds. Every figure is already written. */
export type SideCoin = SideCoinFace & Readonly<{
  key: string;
  value: string;
  /** What the viewer is up or down on it ("$14.10", no sign); null while its cost is unknown. */
  gain: Readonly<{ amount: string; dir: DeltaDir }> | null;
}>;

/** One real trade, by whoever made it. */
export type SideTrade = Readonly<{
  id: string;
  side: "buy" | "sell" | "join";
  /** The trader; null when nobody reported one, and then the coin leads the row. */
  who: Readonly<{ name: string; src?: string | null; toneKey: string; href: string }> | null;
  /** "$42", or in the coin it was paid in; null while the viewer hides amounts. */
  amount: string | null;
  /** The coin's market cap at that trade ("$27.6K"). */
  cap: string | null;
  age: string;
  coin: SideCoinFace;
  /** The whole row in words. */
  label: string;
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
  trades: Readonly<{
    /** Null while they load. */
    rows: readonly SideTrade[] | null;
    following: boolean;
    onFollowing: (following: boolean) => void;
    /** The read failed and there is nothing to show. */
    onRetry?: () => void;
    /** The list stays as it is while the reader is on it. */
    onHold: (held: boolean) => void;
  }>;
  onHide: () => void;
}>;

const SIGN = { up: "+", down: "\u2212", flat: "" } as const;
const DID = { buy: "bought", sell: "sold", join: "joined" } as const;
const ALONE = { buy: "Buy", sell: "Sell", join: "Join" } as const;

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

function TradeRow({ trade: { side, who, amount, cap, age, coin, label } }: Readonly<{ trade: SideTrade }>) {
  const picture = <Tile decorative size={who ? "xs" : "sm"} src={coin.logo} symbol={coin.symbol} toneKey={coin.toneKey} />;
  return <>
    {who ? <AvatarBall decorative name={who.name} size="sm" src={who.src} toneKey={who.toneKey} /> : picture}
    <span className={styles.said}>
      <span className={styles.line}>
        {who && <IntentLink className={styles.who} dir="auto" href={who.href}>{who.name}</IntentLink>}
        <span aria-hidden="true" className={styles.did} data-side={side}>{who ? DID[side] : ALONE[side]}</span>
        {amount && <b aria-hidden="true" className="num">{amount}</b>}
      </span>
      <span className={clsx(styles.line, styles.about)}>
        {who && picture}
        <IntentLink aria-label={label} className={styles.open} href={coin.href ?? "/"}><b dir="auto"><Ticker bare symbol={coin.symbol} /></b></IntentLink>
        {cap && <span aria-hidden="true" className="num">at {cap}</span>}
        <span aria-hidden="true" className={clsx("num", styles.age)}>{age}</span>
      </span>
    </span>
  </>;
}

function LiveTrades({ rows, following, onFollowing, onRetry, onHold, onHide }: SidePanelsProps["trades"] & Readonly<{ onHide?: () => void }>) {
  return <section aria-label="Live trades" className={clsx(styles.card, styles.live)}>
    <Head onHide={onHide} title={<>Live<i aria-hidden="true" className={styles.dot} /></>}>
      <Seg aria-label="Trades by" items={[{ value: "all", label: "All" }, { value: "following", label: "Following" }]}
        onValueChange={(value) => onFollowing(value === "following")} size="sm" tight value={following ? "following" : "all"} />
    </Head>
    {rows === null && !onRetry ? <SkeletonRows count={6} label="Live trades" />
      : rows?.length ? <div className={styles.scroll}
        onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) onHold(false); }}
        onFocus={(event) => { if (event.target.matches(":focus-visible")) onHold(true); }}
        onPointerEnter={(event) => { if (event.pointerType === "mouse") onHold(true); }}
        onPointerLeave={(event) => { if (!event.currentTarget.contains(document.activeElement)) onHold(false); }}>
        <RankMotion as="ul" className={styles.trades} group={following ? "following" : "all"} order={rows.map(({ id }) => id).join()}>
          {rows.map((trade) => <li className={styles.trade} data-list-row={trade.id} key={trade.id}><TradeRow trade={trade} /></li>)}
        </RankMotion>
      </div>
      : onRetry ? <EmptyState action={<KitButton onClick={onRetry} size="sm">Retry</KitButton>} compact role="alert" title="Trades did not load" />
      : <EmptyState compact title={following ? "No trades yet from who you follow" : "No trades yet"} />}
  </section>;
}

/**
 * Home's right side on a wide screen: what you hold and what it made you, above the trades of everyone as they
 * land. One press hides both and the lists take the room back.
 */
export function SidePanels({ coins, trades, onHide }: SidePanelsProps) {
  return <aside aria-label="Your coins and live trades" className={styles.side}>
    {coins && <YourCoins {...coins} onHide={onHide} />}
    <LiveTrades {...trades} onHide={coins ? undefined : onHide} />
  </aside>;
}
