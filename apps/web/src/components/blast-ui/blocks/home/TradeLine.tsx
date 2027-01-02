"use client";

import clsx from "clsx";
import type { ReactNode } from "react";

import { AvatarBall } from "../../kit/AvatarBall.tsx";
import { Tile } from "../../kit/Tile.tsx";
import { IntentLink } from "../../NavigationLink.tsx";
import { Ticker } from "../../Ticker.tsx";
import styles from "./TradeLine.module.css";

/** One real trade, by whoever made it. Every figure is already written. */
export type TradeLineModel = Readonly<{
  id: string;
  side: "buy" | "sell" | "join";
  /** The trader; null when nobody reported one, and then the coin leads the line. */
  who: Readonly<{ name: string; src?: string | null; toneKey: string; href: string }> | null;
  /** "$42", or in the coin it was paid in; null while the viewer hides amounts. */
  amount: string | null;
  /** The coin's market cap at that trade ("$27.6K"). */
  cap: string | null;
  /** "5m". */
  age: string;
  coin: Readonly<{ symbol: string; logo?: string | null; toneKey?: string; href?: string }>;
  /** The whole line in words. */
  label: string;
}>;

const DID = { buy: "bought", sell: "sold", join: "joined" } as const;
const ALONE = { buy: "Buy", sell: "Sell", join: "Join" } as const;

/** The trader's picture opens them too, over the whole start of the line. */
function Face({ who, feed }: Readonly<{ who: NonNullable<TradeLineModel["who"]>; feed: boolean }>) {
  return <IntentLink aria-hidden="true" className={styles.face} href={who.href} tabIndex={-1}>
    <AvatarBall decorative name={who.name} size={feed ? "default" : "sm"} src={who.src} toneKey={who.toneKey} />
  </IntentLink>;
}

/** "2m ago at $9.4K", the feed's second line. */
function When({ age, cap }: Pick<TradeLineModel, "age" | "cap">) {
  return <span aria-hidden="true" className={clsx("num", styles.line, styles.about)}>
    {age === "now" ? age : `${age} ago`}{cap && <span className={styles.cap}>at {cap}</span>}
  </span>;
}

/** Who, what they did, and for how much. */
function Deed({ who, side, amount }: Pick<TradeLineModel, "who" | "side" | "amount">) {
  return <span className={clsx(styles.line, styles.deed)}>
    {who && <span className={styles.who} dir="auto"><IntentLink href={who.href}>{who.name}</IntentLink></span>}
    <span aria-hidden="true" className={styles.did} data-side={side}>{who ? DID[side] : ALONE[side]}</span>
    {amount && <b aria-hidden="true" className="num">{amount}</b>}
  </span>;
}

/**
 * A trade on one line: who, what they did, and the coin, which the whole line opens. `side` is the narrow panel beside
 * the lists, with the coin on the second line; `feed` stands among theses, its buy at the end, and has the coin on the
 * first line where the line is wide enough.
 */
export function TradeLine({ trade: { side, who, amount, cap, age, coin, label }, variant, fresh, buy }: Readonly<{
  trade: TradeLineModel;
  variant: "side" | "feed";
  /** It landed while the reader looked on: it fades in once. */
  fresh?: boolean;
  buy?: ReactNode;
}>) {
  const feed = variant === "feed";
  const picture = <Tile decorative size={who ? "xs" : feed ? "default" : "sm"} src={coin.logo} symbol={coin.symbol} toneKey={coin.toneKey} />;
  const about = <>
    {who && picture}
    <b className={styles.open} dir="auto"><IntentLink aria-label={label} href={coin.href ?? "/"}><Ticker bare symbol={coin.symbol} /></IntentLink></b>
  </>;
  return <div className={clsx(styles.trade, feed ? styles.feed : styles.beside, fresh && "k-new")}>
    {who ? <Face feed={feed} who={who} /> : picture}
    <span className={styles.said}>
      <Deed amount={amount} side={side} who={who} />
      {feed ? <>
        <span className={clsx(styles.line, styles.coin)}>{about}</span>
        <When age={age} cap={cap} />
      </> : <span className={clsx(styles.line, styles.about)}>
        {about}
        {cap && <span aria-hidden="true" className={clsx("num", styles.cap)}>at {cap}</span>}
        <span aria-hidden="true" className={clsx("num", styles.age)}>{age}</span>
      </span>}
    </span>
    {buy && <span className={styles.buy}>{buy}</span>}
  </div>;
}
