"use client";

import { BoardAction } from "#web/components/blast-ui/kit/BoardAction.tsx";
import clsx from "clsx";

import { AvatarBall } from "../../../kit/AvatarBall.tsx";
import { QuickBuy } from "../../../kit/QuickBuy.tsx";
import { VerifiedMark } from "../../../kit/Tag.tsx";
import { Tile } from "../../../kit/Tile.tsx";
import { ReplyIcon, RocketIcon, ShareIcon, SharedIcon } from "./post-icons.tsx";
import { rocketWords, replyWords, type PostHandlers, type PostView } from "./post.ts";
import { postMeta, tileTint } from "./post-parts.ts";
import { CoinWell, PostBody, PostFooter } from "./PostParts.tsx";
import styles from "./PostRow.module.css";
import { TradeDisclosure } from "./TradeDisclosure.tsx";
import { PostRepliesRegion } from "./PostRepliesRegion.tsx";

/**
 * One phone post (the board's `hp` row), in the desktop row's order: who and when, the headline
 * and words (a press opens them with the replies), the coin well, what the trades say, then reply,
 * rocket and share beside the one-tap buy.
 */
export function PhonePost({ post, handlers }: Readonly<{ post: PostView; handlers: PostHandlers }>) {
  const { author } = post;
  return (
    <article className={clsx("hp", post.fresh && "k-new", post.open && "hp-x")} data-list-row={post.id} data-pid={post.id}>
      <div>
        {author.kind === "team" ? (
          <Tile decorative src={author.logo} symbol={author.symbol} tone={tileTint(author.tone)} toneKey={author.toneKey} />
        ) : (
          <AvatarBall decorative name={author.name} src={author.avatar} tone={author.tone} toneKey={author.toneKey} />
        )}
      </div>
      <div className={clsx("hp-main", styles.main)}>
        <div className="hp-top">
          <span className="k-name">
            <span>{author.name}</span>
            {author.verified ? <VerifiedMark size="s" /> : null}
          </span>
          <span className="hp-meta">{postMeta(post)}</span>
        </div>
        <PostBody frame="phone" post={post} onToggle={() => handlers.onToggle(post.id)} />
        {post.coin ? <CoinWell coin={post.coin} frame="phone" /> : null}
        <PostFooter lead={<TradeDisclosure handlers={handlers} post={post} />} actions={<PhoneActions handlers={handlers} post={post} />} buy={post.quickBuy ? (
          <QuickBuy amount={post.quickBuy.amount} coin={post.quickBuy.coin} busy={post.quickBuy.busy} disabled={post.quickBuy.disabled} form="phone-post"
            label={post.quickBuy.label} onClick={() => handlers.onBuy(post.id)} signs={post.quickBuy.signs} />
        ) : null} />
        {post.open && post.replies ? <PostRepliesRegion form="phone" handlers={handlers} id={post.id} replies={post.replies} /> : null}
      </div>
    </article>
  );
}

/** Reply, rocket and share; a count shows only once there is one. */
function PhoneActions({ post, handlers }: Readonly<{ post: PostView; handlers: PostHandlers }>) {
  return (
    <>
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
    </>
  );
}
