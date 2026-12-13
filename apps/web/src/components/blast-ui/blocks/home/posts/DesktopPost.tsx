"use client";

import { Button } from "@base-ui/react/button";
import clsx from "clsx";
import Link from "next/link";

import { AvatarBall } from "../../../kit/AvatarBall.tsx";
import { Delta, RollText } from "../../../kit/Delta.tsx";
import { QuickBuy } from "../../../kit/QuickBuy.tsx";
import { Sparkline } from "../../../kit/Sparkline.tsx";
import { hasSpark } from "../../../kit/sparkline-data.ts";
import { VerifiedMark } from "../../../kit/Tag.tsx";
import { ReplyIcon, RocketIcon, ShareIcon, SharedIcon } from "./post-icons.tsx";
import { coinWords, rocketWords, replyWords, type PostCoin, type PostHandlers, type PostView } from "./post.ts";
import { PostArt } from "./PostArt.tsx";
import styles from "./DesktopPost.module.css";
import standout from "../Standout.module.css";
import { TradeDisclosure } from "./TradeDisclosure.tsx";
import { PostRepliesRegion } from "./PostRepliesRegion.tsx";

/**
 * One desktop post (the board's `hp hpp` card): who and when, the headline and text (a press opens
 * it in full, with its replies), the coin well with its live figures, one-tap buy and curve, then
 * reply, rocket and share.
 */
export function DesktopPost({ post, handlers }: Readonly<{ post: PostView; handlers: PostHandlers }>) {
  const { author } = post;
  const meta = author.handle ? `${author.handle} · ${post.ago}` : post.ago;
  return (
    <article className={clsx("hp hpp", post.fresh && "k-new", post.open && "hp-x")} data-list-row={post.id} data-pid={post.id} data-t={post.coin?.symbol}>
      <div className="hp-av">
        {author.kind === "team" ? (
          <PostArt logo={author.logo} symbol={author.symbol} />
        ) : (
          <AvatarBall decorative name={author.name} src={author.avatar} tone={author.tone} toneKey={author.toneKey} />
        )}
      </div>
      <div className="hp-main">
        <div className="hp-l1">
          <span className="hp-name">{author.name}</span>
          {author.verified ? <VerifiedMark size="s" tip /> : null}
          <span className="hp-meta">{meta}</span>
        </div>
        <Button aria-expanded={post.open} aria-label={post.label} className="hp-body hp-open" onClick={() => handlers.onToggle(post.id)}>
          {post.head ? (
            <span className="hp-hd num" data-k={post.headKind}>
              {post.head}
              {post.multiple ? <span className="hp-x3">{post.multiple}</span> : null}
            </span>
          ) : null}
          {post.text ? <span className="hp-text">{post.text}</span> : null}
        </Button>
        {post.coin ? <CoinWell coin={post.coin} post={post} onBuy={(dialog) => handlers.onBuy(post.id, dialog)} /> : null}
        <PostActions handlers={handlers} post={post} />
        <TradeDisclosure handlers={handlers} post={post} />
        {post.open && post.replies ? <PostRepliesRegion form="desktop" handlers={handlers} id={post.id} replies={post.replies} /> : null}
      </div>
    </article>
  );
}

/** Reply, rocket and share; a count shows only once there is one. */
function PostActions({ post, handlers }: Readonly<{ post: PostView; handlers: PostHandlers }>) {
  return (
    <div className="hp-acts">
      {post.replies ? (
        <Button aria-expanded={post.open} aria-label={replyWords(post.replies.count)} className="hp-n hp-rk" onClick={() => handlers.onToggle(post.id)}>
          <ReplyIcon className="i" />
          {post.replies.count ? <span className="num">{post.replies.count}</span> : null}
        </Button>
      ) : null}
      <Button aria-label={rocketWords(post.rockets.count)} aria-pressed={post.rockets.pressed} className="hp-n hp-rk" onClick={() => handlers.onRocket(post.id)}>
        <RocketIcon className="i" />
        {post.rockets.count ? <span className="num">{post.rockets.count}</span> : null}
      </Button>
      <Button aria-label={post.shared ? "Link copied" : "Share"} className="hp-n hp-rk hp-sh" data-on={String(post.shared)} onClick={() => handlers.onShare(post.id)}>
        {post.shared ? <SharedIcon className="i ok-in" /> : <ShareIcon className="i" form="desktop" />}
      </Button>
    </div>
  );
}

/** The coin well (`hp-q`): the coin's link with its line and figures, the buy, and the curve while it fills. */
export function CoinWell({ coin, post, onBuy }: Readonly<{ coin: PostCoin; post: Pick<PostView, "quickBuy">; onBuy: (dialog: boolean) => void }>) {
  return (
    <div className="hp-q">
      <Link aria-label={coinWords(coin, "desktop")} className="hp-qa" href={coin.href}>
        <PostArt logo={coin.logo} small symbol={coin.symbol} />
        <span aria-hidden="true" className="hp-qn">
          <span className="hp-qname">{coin.name}</span>
          <span className="hp-qt num">{`$${coin.symbol}`}</span>
        </span>
        {hasSpark(coin.spark) ? <Sparkline form="posts" values={coin.spark} /> : null}
        <CoinFigures coin={coin} />
      </Link>
      {post.quickBuy ? (
        <QuickBuy amount={post.quickBuy.amount} coin={post.quickBuy.coin} busy={post.quickBuy.busy} disabled={post.quickBuy.disabled} form="desktop" label={post.quickBuy.label} onClick={(event) => onBuy(event.shiftKey)} signs={post.quickBuy.signs}
          tip={post.quickBuy.tip} />
      ) : null}
      {coin.curve === null ? null : <Curve percent={coin.curve} />}
    </div>
  );
}

/** The well's figures (`hp-qv`): market cap (or price) and the change, bold when they stand out on the list. */
function CoinFigures({ coin }: Readonly<{ coin: PostCoin }>) {
  const figure = coin.marketCap ?? coin.price;
  if (!figure && !coin.change) return null;
  return (
    <span aria-hidden="true" className="hp-qv num">
      {figure ? (
        <span className={clsx("hp-mc", coin.marketCap && coin.standout?.marketCap && standout.emphasis)}>
          <RollText before={coin.marketCap ? coin.before?.marketCap : undefined} text={figure} tick={coin.tick} />
        </span>
      ) : null}
      {coin.change ? (
        <Delta
          before={coin.before?.change}
          className={coin.standout?.change && coin.change.dir === "up" ? standout.emphasis : undefined}
          digits
          dir={coin.change.dir}
          text={coin.change.text}
          tick={coin.tick}
        />
      ) : null}
    </span>
  );
}

/**
 * The board's curve colour: pink deepening as the curve fills, gold from 90%.
 * Exported for the tests and the examples.
 */
export function curveColor(percent: number): string {
  if (percent >= 90) return "var(--c-gold,#F4C063)";
  const k = Math.min(percent / 90, 1);
  return `hsl(332 ${40 + k * 60}% ${62 - k * 6}%)`;
}

/** The curve bar (`hp-cv`); its width and colour are set on the element (no inline style attribute). */
export function Curve({ percent }: Readonly<{ percent: number }>) {
  const value = Math.max(0, Math.min(100, Math.floor(percent)));
  return (
    <div aria-label={`Curve ${value}% filled`} className="hp-cv" role="img">
      <span aria-hidden="true">Bonding curve</span>
      <span aria-hidden="true" className="hp-bar">
        <i className={styles.fill} ref={(node) => {
          node?.style.setProperty("--w", `${value}%`);
          node?.style.setProperty("--c", curveColor(value));
        }} />
      </span>
      <span aria-hidden="true" className="num">{`${value}%`}</span>
    </div>
  );
}
