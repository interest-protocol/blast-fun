"use client";

import clsx from "clsx";
import type { ReactNode } from "react";

import { RollText } from "../../kit/Delta.tsx";
import { PositionWell } from "./PositionWell.tsx";
import { ThesisPost, type ThesisObserver, type ThesisOpen } from "./ThesisPost.tsx";
import styles from "./PostedThesis.module.css";

/** What the coin's price did since the thesis was posted. A loss is drawn as big as a win. */
export type ThesisResult = Readonly<{ text: string; tone: "up" | "down" | null }>;

/** What the author did with the coin since: kept or grown, reduced, or neither. */
export type ThesisHold = Readonly<{ text: string; tone?: "up" | "sold" }>;

/** What the author has in the coin now, and what they made on it. `value` is null once they sold it all. */
export type ThesisBag = Readonly<{ value: string | null; profit: Readonly<{ usd: string; /** Null where what it cost is not known. */ share: string | null; tone?: "up" | "down" }> | null }>;

export type PostedThesisView = Readonly<{
  id: string;
  symbol: string;
  text: string;
  /** "3d". */
  ago: string;
  hold: ThesisHold | null;
  /** Null for somebody who keeps it private. */
  bag?: ThesisBag | null;
  /** Null while either price is unknown. */
  result: ThesisResult | null;
  /** The coin when the thesis was posted and now, in one measure ("$84K", "$286K"); null when unknown. */
  from: string | null;
  to: string | null;
}>;

/**
 * A person's words about a coin. Over every coin: who and when, what became of their position, what the price did since
 * on the right edge, the words, large, and the coin in a well with what they have in it and made on it. Without `coin`, on its own page: who, when and at what
 * market cap; what they have in it now and made on it on the right edge; the words; then what the coin did since and
 * what they did.
 */
export function PostedThesis({ thesis, avatar, author, verified, role, coin, press, actions, buy, observe }: Readonly<{
  thesis: PostedThesisView;
  avatar: ReactNode;
  author: ReactNode;
  verified?: boolean;
  /** Who the author is to the coin ("Dev"). */
  role?: string;
  /** The coin's art and page, where the list is not about one coin. */
  coin?: Readonly<{ mark: ReactNode; href: string }>;
  /** Opens long words in place, in a grid of cards of one height. */
  press?: ThesisOpen;
  actions?: ReactNode;
  buy?: ReactNode;
  observe?: ThesisObserver;
}>) {
  const { symbol, from, to, hold, bag } = thesis;
  const has = bag ? bag.value ?? "Closed" : null, made = bag?.profit;
  if (!coin) return <OnItsCoin thesis={thesis} avatar={avatar} author={author} verified={verified} role={role} actions={actions} observe={observe} />;
  return (
    <ThesisPost
      words="lead" rowId={thesis.id} observe={observe} coin={symbol} avatar={avatar} author={author} verified={verified} role={role}
      time={<span className={styles.when}>{thesis.ago}{hold ? <> · <span className={styles.hold} data-tone={hold.tone}>{hold.text}</span></> : null}</span>}
      stamp={<Result result={thesis.result} />}
      body={thesis.text} press={press} actions={actions} buy={buy}
      well={
        <PositionWell compact href={coin.href} label={[`$${symbol}`, has && `their position ${has}`, made && `profit ${made.usd}`, from && `posted at ${from}`, to && `now ${to}`].filter(Boolean).join(", ")}
          position={{ mark: coin.mark, title: <span className={styles.ticker}>{`$${symbol}`}</span>, stats: [
            // Both columns stay, empty, for one kept private: every thesis's figures line up.
            { label: "Position", value: has && <RollText text={has} /> },
            { label: "Profit", value: made ? made.usd : null, tone: made?.tone },
            { label: "Posted at", value: from },
            { label: "Now", value: to && <RollText text={to} /> },
          ] }} />
      }
    />
  );
}

/** The result, over what it is measured from. */
function Result({ result }: Pick<PostedThesisView, "result">) {
  return (
    <span className={clsx(styles.result, "num")}>
      <b data-tone={result?.tone ?? undefined}>{result ? <RollText text={result.text} /> : null}</b>
      <small>{result ? "since posted" : null}</small>
    </span>
  );
}

function OnItsCoin({ thesis: { id, symbol, text, ago, from, bag, result, hold }, ...author }: Readonly<{
  thesis: PostedThesisView; avatar: ReactNode; author: ReactNode; verified?: boolean; role?: string; actions?: ReactNode; observe?: ThesisObserver;
}>) {
  return <ThesisPost {...author} rowId={id} coin={symbol} oneLine body={text}
    time={from ? `${ago} at ${from}` : ago} stamp={<Bag bag={bag} />}
    lead={result || hold ? <span className={clsx(styles.since, "num")}>
      {result && <span><span className={styles.named}>{`$${symbol} `}</span>since <b data-tone={result.tone ?? undefined}><RollText text={result.text} /></b></span>}
      {hold && <span className={styles.did} data-tone={hold.tone}>{hold.text.charAt(0).toUpperCase() + hold.text.slice(1)}</span>}
    </span> : null} />;
}

/** "$41.2K +18%", or "Closed −12%". A private one leaves the edge empty. */
function Bag({ bag }: Pick<PostedThesisView, "bag">) {
  if (!bag) return <span className={styles.bag} />;
  return <span className={clsx(styles.bag, "num")}>
    <span className="sr-only">Their position now: </span>
    {bag.value === null ? <span className={styles.closed}>Closed</span> : <b><RollText text={bag.value} /></b>}
    {bag.profit && <span className={styles.profit} data-tone={bag.profit.tone} title="Profit on all their trades of this coin">{bag.profit.share ?? bag.profit.usd}</span>}
  </span>;
}
