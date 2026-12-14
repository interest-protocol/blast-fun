"use client";

import { BoardAction } from "#web/components/blast-ui/kit/BoardAction.tsx";
import clsx from "clsx";
import Link from "next/link";

import { AvatarBall } from "../../../kit/AvatarBall.tsx";
import { Delta, RollText } from "../../../kit/Delta.tsx";
import { QuickBuy } from "../../../kit/QuickBuy.tsx";
import { VerifiedMark } from "../../../kit/Tag.tsx";
import { Tile, type TileTone } from "../../../kit/Tile.tsx";
import { ReplyIcon, RocketIcon, ShareIcon, SharedIcon } from "./post-icons.tsx";
import { coinWords, rocketWords, replyWords, type PostCoin, type PostHandlers, type PostView } from "./post.ts";
import styles from "./PostsPanel.module.css";
import standout from "../Standout.module.css";
import { Curve } from "./DesktopPost.tsx";
import { TradeDisclosure } from "./TradeDisclosure.tsx";
import { PostRepliesRegion } from "./PostRepliesRegion.tsx";

/** A tile takes only the four tile tints; a buyer tint falls back to the key's own. */
function tileTint(tone: PostView["author"]["tone"]): TileTone | undefined {
  return tone === "violet" || tone === "cyan" || tone === "warn" || tone === "neutral" ? tone : undefined;
}

/**
 * One phone post (the board's `hp` row): who and when, the text (a press opens it with its
 * replies), the coin line with its live figures, then reply, rocket, share and the one-tap buy.
 * The phone shows the post's own words; a post without any shows its headline.
 */
export function PhonePost({ post, handlers }: Readonly<{ post: PostView; handlers: PostHandlers }>) {
  const { author } = post;
  const meta = author.handle ? `${author.handle} · ${post.ago}` : post.ago;
  return (
    <article className={clsx("hp", post.fresh && "k-new", post.open && "hp-x")} data-list-row={post.id} data-pid={post.id}>
      <div>
        {author.kind === "team" ? (
          <Tile decorative src={author.logo} symbol={author.symbol} tone={tileTint(author.tone)} toneKey={author.toneKey} />
        ) : (
          <AvatarBall decorative name={author.name} src={author.avatar} tone={author.tone} toneKey={author.toneKey} />
        )}
      </div>
      <div className="hp-main">
        <div className="hp-top">
          <span className="k-name">
            <span>{author.name}</span>
            {author.verified ? <VerifiedMark size="s" /> : null}
          </span>
          <span className="hp-meta">{meta}</span>
        </div>
        <BoardAction surface="phonePostOpen" aria-expanded={post.open} onClick={() => handlers.onToggle(post.id)}>
          {post.text ?? post.head ?? ""}
        </BoardAction>
        {post.coin ? <CoinLine coin={post.coin} /> : null}
        {post.coin?.curve != null ? <Curve percent={post.coin.curve} /> : null}
        <PhoneActions handlers={handlers} post={post} />
        <TradeDisclosure handlers={handlers} post={post} />
        {post.open && post.replies ? <PostRepliesRegion form="phone" handlers={handlers} id={post.id} replies={post.replies} /> : null}
      </div>
    </article>
  );
}

/** Reply, rocket, share and the one-tap buy; a count shows only once there is one. */
function PhoneActions({ post, handlers }: Readonly<{ post: PostView; handlers: PostHandlers }>) {
  return (
    <div className={clsx("hp-acts", styles.phoneActions)}>
      {post.replies ? (
        <BoardAction surface="phonePostAction" aria-expanded={post.open} aria-label={replyWords(post.replies.count, "phone")} onClick={() => handlers.onToggle(post.id)}>
          <ReplyIcon />
          {post.replies.count ? <span className="num">{post.replies.count}</span> : null}
        </BoardAction>
      ) : null}
      <BoardAction surface="phonePostRocket" aria-label={rocketWords(post.rockets.count)} aria-pressed={post.rockets.pressed} onClick={() => handlers.onRocket(post.id)}>
        <RocketIcon />
        {post.rockets.count ? <span className="num">{post.rockets.count}</span> : null}
      </BoardAction>
      <BoardAction surface="phonePostAction" aria-label={post.shared ? "Link copied" : "Share"} data-on={String(post.shared)} onClick={() => handlers.onShare(post.id)}>
        {post.shared ? <SharedIcon /> : <ShareIcon form="phone" />}
      </BoardAction>
      {post.quickBuy ? (
        <QuickBuy amount={post.quickBuy.amount} coin={post.quickBuy.coin} busy={post.quickBuy.busy} disabled={post.quickBuy.disabled} form="phone-post" label={post.quickBuy.label} onClick={() => handlers.onBuy(post.id)} signs={post.quickBuy.signs} />
      ) : null}
    </div>
  );
}

/** The coin line (`hp-coin`): tile, ticker, market cap (its digits roll on a live update) and the day's change. */
export function CoinLine({ coin }: Readonly<{ coin: PostCoin }>) {
  const figure = coin.marketCap ?? coin.price;
  return (
    <Link aria-label={coinWords(coin, "phone")} className="hp-coin" href={coin.href}>
      <Tile decorative size="sm" src={coin.logo} symbol={coin.symbol} tone={tileTint(coin.tone)} toneKey={coin.toneKey} />
      <span className="hp-cn">
        <b className="num">{coin.symbol}</b>
        {figure ? (
          <span className="k-row-sub">
            {coin.marketCap ? "MC " : "Price "}
            <span aria-hidden="true" className={coin.marketCap && coin.standout?.marketCap ? standout.emphasis : undefined}>
              <RollText before={coin.marketCap ? coin.before?.marketCap : undefined} text={figure} tick={coin.tick} />
            </span>
            <span className="vh">{figure}</span>
          </span>
        ) : null}
      </span>
      {/* The board draws the phone's change as one run; the market cap's digits carry the roll. */}
      {coin.change ? (
        <Delta className={coin.standout?.change && coin.change.dir === "up" ? standout.emphasis : undefined} dir={coin.change.dir} text={coin.change.text} />
      ) : null}
    </Link>
  );
}
