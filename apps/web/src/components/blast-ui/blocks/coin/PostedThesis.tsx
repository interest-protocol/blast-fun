"use client";

import clsx from "clsx";
import type { ReactNode } from "react";

import { RollText } from "../../kit/Delta.tsx";
import type { OpeningCoin } from "../../opening-coin.ts";
import { PositionWell } from "./PositionWell.tsx";
import { ThesisPost, type ThesisOpen } from "./ThesisPost.tsx";
import styles from "./PostedThesis.module.css";

/** What the coin's price did since the thesis was posted. A loss is drawn as big as a win. */
export type ThesisResult = Readonly<{ text: string; tone: "up" | "down" | null }>;

/** What the author did with the coin since: green kept or grown, else quiet. */
export type ThesisHold = Readonly<{ text: string; tone?: "up" }>;

export type PostedThesisView = Readonly<{
  id: string;
  symbol: string;
  text: string;
  /** "3d". */
  ago: string;
  hold: ThesisHold | null;
  /** Null while either price is unknown. */
  result: ThesisResult | null;
  /** The coin when the thesis was posted and now, in one measure ("$84K", "$286K"); null when unknown. */
  from: string | null;
  to: string | null;
}>;

/**
 * A person's words about a coin: who and when, what became of their position, what the price did since on the right
 * edge, then the words, first and large. With `coin` the well names it with its value at the post and now; without, on
 * the coin's own page, both stand under the result. The result's place is kept while it is unknown.
 */
export function PostedThesis({ thesis, avatar, author, verified, role, coin, press, actions, buy }: Readonly<{
  thesis: PostedThesisView;
  avatar: ReactNode;
  author: ReactNode;
  verified?: boolean;
  /** Who the author is to the coin ("Dev"). */
  role?: string;
  /** The coin's art, page and what that page's loading picture shows, where the list is not about one coin. */
  coin?: Readonly<{ mark: ReactNode; href: string; destinationCoin: OpeningCoin }>;
  /** Opens long words in place, in a grid of cards of one height. */
  press?: ThesisOpen;
  actions?: ReactNode;
  buy?: ReactNode;
}>) {
  const { symbol, from, to, hold } = thesis;
  return (
    <ThesisPost
      words="lead" rowId={thesis.id} coin={symbol} avatar={avatar} author={author} verified={verified} role={role}
      time={<span className={styles.when}>{thesis.ago}{hold ? <> · <span className={styles.hold} data-tone={hold.tone}>{hold.text}</span></> : null}</span>}
      stamp={<Result thesis={thesis} span={!coin} />}
      body={thesis.text} press={press} actions={actions} buy={buy}
      well={coin ? (
        <PositionWell compact destinationCoin={coin.destinationCoin} href={coin.href} label={[`$${symbol}`, from && `posted at ${from}`, to && `now ${to}`].filter(Boolean).join(", ")}
          position={{ mark: coin.mark, title: <span className={styles.ticker}>{`$${symbol}`}</span>, stats: [
            { label: "Posted at", value: from },
            { label: "Now", value: to && <RollText text={to} /> },
          ] }} />
      ) : null}
    />
  );
}

/** The result, over what it is measured from. */
function Result({ thesis: { result, from, to }, span }: Readonly<{ thesis: PostedThesisView; span: boolean }>) {
  return (
    <span className={clsx(styles.result, "num")}>
      <b data-tone={result?.tone ?? undefined}>{result ? <RollText text={result.text} /> : null}</b>
      <small>{span ? <Span from={from} to={to} /> : result ? "since posted" : null}</small>
    </span>
  );
}

/** "$84K → $286K". */
function Span({ from, to }: Pick<PostedThesisView, "from" | "to">) {
  if (!from || !to) return null;
  return <><span className="sr-only">From </span>{from}<span aria-hidden="true"> → </span><span className="sr-only"> to </span>{to}</>;
}
