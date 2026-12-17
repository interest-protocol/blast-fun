"use client";

import { bondingPaint } from "#web/components/blast-ui/artwork-colors.ts";
import { BoardAction } from "#web/components/blast-ui/kit/BoardAction.tsx";
import clsx from "clsx";
import type { ReactNode } from "react";

import { Delta, RollText } from "../../../kit/Delta.tsx";
import { Tile, type TileTone } from "../../../kit/Tile.tsx";
import { PositionWell } from "../../coin/ThesisPost.tsx";
import standout from "../Standout.module.css";
import { coinWords, type PostCoin, type PostView } from "./post.ts";
import { PostArt } from "./PostArt.tsx";
import styles from "./PostRow.module.css";

export type PostFrame = "desktop" | "phone";

/** A tile takes only the four tile tints; a buyer tint falls back to the key's own. */
export function tileTint(tone: PostView["author"]["tone"]): TileTone | undefined {
  return tone === "violet" || tone === "cyan" || tone === "warn" || tone === "neutral" ? tone : undefined;
}

/** "Nova Fox · 4m": the handle is a secondary fact, shown once the post is open. */
export function postMeta(post: Pick<PostView, "author" | "ago" | "open">): string {
  return post.open && post.author.handle ? `${post.author.handle} · ${post.ago}` : post.ago;
}

/**
 * The post's press target: the headline first (green a buy, red a sell), then the words, three
 * lines until the post is open. Both frames show both.
 */
export function PostBody({ post, frame, onToggle }: Readonly<{ post: PostView; frame: PostFrame; onToggle: () => void }>) {
  if (!post.head && !post.text) return null;
  return (
    <BoardAction surface={frame === "desktop" ? "postOpen" : "phonePostOpen"} className={styles.body} aria-expanded={post.open} onClick={onToggle}>
      {post.head ? (
        <span className={clsx(styles.head, "num")} data-k={post.headKind}>
          {post.head}
          {post.multiple ? <span className={styles.multiple}>{post.multiple}</span> : null}
        </span>
      ) : null}
      {post.text ? <span className={styles.text}>{post.text}</span> : null}
    </BoardAction>
  );
}

/**
 * The coin well, one for every frame and every row: the coin on the left, its market cap (or
 * price) and the day's change in fixed columns on the right, so the figures of every row line up
 * even when one is missing; the curve under them while it fills. The whole well opens the coin.
 * On a phone it also spans the avatar column, so the figures stay beside the coin on a small phone.
 */
export function CoinWell({ coin, frame }: Readonly<{ coin: PostCoin; frame: PostFrame }>) {
  const figure = coin.marketCap ?? coin.price;
  const mark = frame === "desktop"
    ? <PostArt logo={coin.logo} small symbol={coin.symbol} />
    : <Tile decorative size="sm" src={coin.logo} symbol={coin.symbol} tone={tileTint(coin.tone)} toneKey={coin.toneKey} />;
  // Spoken in the order it is seen: the ticker, the name, the figures, the curve.
  const label = coin.curve === null ? coinWords(coin, "phone", true) : `${coinWords(coin, "phone", true)}, curve ${Math.floor(coin.curve)}% filled`;
  return (
    <div className={clsx(styles.wellSlot, frame === "phone" && styles.wide)}>
    <PositionWell compact href={coin.href} label={label}
      foot={coin.curve === null ? null : <Curve percent={coin.curve} />}
      position={{
        mark,
        title: <span className={styles.ticker}>{`$${coin.symbol}`}</span>,
        sub: <span className={styles.name}>{coin.name}</span>,
        stats: [
          {
            label: coin.marketCap ? "MC" : "Price",
            value: figure ? (
              <span className={coin.marketCap && coin.standout?.marketCap ? standout.emphasis : undefined}>
                <RollText before={coin.marketCap ? coin.before?.marketCap : undefined} text={figure} tick={coin.tick} />
              </span>
            ) : null,
          },
          {
            label: "24h",
            value: coin.change ? (
              <Delta before={coin.before?.change} className={coin.standout?.change && coin.change.dir === "up" ? standout.emphasis : undefined}
                digits dir={coin.change.dir} text={coin.change.text} tick={coin.tick} />
            ) : null,
          },
        ],
      }} />
    </div>
  );
}

/**
 * The board's curve colour: pink deepening as the curve fills, gold from 90%.
 * Exported for the tests and the examples.
 */
export function curveColor(percent: number): string {
  if (percent >= 90) return "var(--bonding-gold)";
  return bondingPaint(percent, "post");
}

/** The curve bar under the well's figures; its width and colour are set on the element (no inline style attribute). */
export function Curve({ percent }: Readonly<{ percent: number }>) {
  const value = Math.max(0, Math.min(100, Math.floor(percent)));
  return (
    <span aria-hidden="true" className={styles.curve}>
      <span>Bonding curve</span>
      <span className={styles.bar}>
        <i className={styles.fill} ref={(node) => {
          node?.style.setProperty("--w", `${value}%`);
          node?.style.setProperty("--c", curveColor(value));
        }} />
      </span>
      <span className={clsx(styles.percent, "num")}>{`${value}%`}</span>
    </span>
  );
}

/** Buys against sells (or buyers against sellers), then the tap that shows more. */
export function Evidence({ up, down, children }: Readonly<{ up: string; down: string; children?: ReactNode }>) {
  return (
    <div className={styles.evidence}>
      <span className={styles.split}>
        <span data-tone="up">{up}</span>
        <span data-tone="down">{down}</span>
      </span>
      {children}
    </div>
  );
}

/**
 * The row's last line: what the trades say on the left, then reply, rocket and share beside the
 * one-tap buy on the right, its edge on the well's. On a narrow row the actions wrap under the trades
 * and stay on the right, so the buy never moves.
 */
export function PostFooter({ lead, actions, buy }: Readonly<{ lead?: ReactNode; actions: ReactNode; buy: ReactNode }>) {
  return (
    <div className={styles.tail}>
      {lead}
      <div className={styles.footer}>
        <div className={styles.actions}>{actions}</div>
        {buy}
      </div>
    </div>
  );
}
