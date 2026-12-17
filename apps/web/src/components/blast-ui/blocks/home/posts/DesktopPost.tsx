"use client";

import { BoardAction } from "#web/components/blast-ui/kit/BoardAction.tsx";
import clsx from "clsx";

import { AvatarBall } from "../../../kit/AvatarBall.tsx";
import { QuickBuy } from "../../../kit/QuickBuy.tsx";
import { VerifiedMark } from "../../../kit/Tag.tsx";
import { ReplyIcon, RocketIcon, ShareIcon, SharedIcon } from "./post-icons.tsx";
import { rocketWords, replyWords, type PostHandlers, type PostView } from "./post.ts";
import { PostArt } from "./PostArt.tsx";
import { postMeta } from "./post-parts.ts";
import { CoinWell, PostBody, PostFooter } from "./PostParts.tsx";
import styles from "./PostRow.module.css";
import { TradeDisclosure } from "./TradeDisclosure.tsx";
import { PostRepliesRegion } from "./PostRepliesRegion.tsx";

/**
 * One desktop post (the board's `hp hpp` row): who and when, the headline and words (a press
 * opens them in full, with the replies), the coin well with its live figures and curve, what the
 * trades say, then reply, rocket and share beside the one-tap buy.
 */
export function DesktopPost({ post, handlers }: Readonly<{ post: PostView; handlers: PostHandlers }>) {
  const { author } = post;
  return (
    <article className={clsx("hp hpp", post.fresh && "k-new", post.open && "hp-x")} data-list-row={post.id} data-pid={post.id} data-t={post.coin?.symbol}>
      <div className="hp-av">
        {author.kind === "team" ? (
          <PostArt logo={author.logo} symbol={author.symbol} />
        ) : (
          <AvatarBall decorative name={author.name} src={author.avatar} tone={author.tone} toneKey={author.toneKey} />
        )}
      </div>
      <div className={clsx("hp-main", styles.main)}>
        <div className="hp-l1">
          <span className="hp-name">{author.name}</span>
          {author.verified ? <VerifiedMark size="s" tip /> : null}
          <span className="hp-meta">{postMeta(post)}</span>
        </div>
        <PostBody frame="desktop" post={post} onToggle={() => handlers.onToggle(post.id)} />
        {post.coin ? <CoinWell coin={post.coin} frame="desktop" /> : null}
        <PostFooter lead={<TradeDisclosure handlers={handlers} post={post} />} actions={<PostActions handlers={handlers} post={post} />} buy={post.quickBuy ? (
          <QuickBuy amount={post.quickBuy.amount} coin={post.quickBuy.coin} busy={post.quickBuy.busy} disabled={post.quickBuy.disabled} form="desktop" label={post.quickBuy.label}
            onClick={(event) => handlers.onBuy(post.id, event.shiftKey)} signs={post.quickBuy.signs} tip={post.quickBuy.tip} />
        ) : null} />
        {post.open && post.replies ? <PostRepliesRegion form="desktop" handlers={handlers} id={post.id} replies={post.replies} /> : null}
      </div>
    </article>
  );
}

/** Reply, rocket and share; a count shows only once there is one. */
function PostActions({ post, handlers }: Readonly<{ post: PostView; handlers: PostHandlers }>) {
  return (
    <>
      {post.replies ? (
        <BoardAction surface="postReply" aria-expanded={post.open} aria-label={replyWords(post.replies.count)} onClick={() => handlers.onToggle(post.id)}>
          <ReplyIcon className="i" />
          {post.replies.count ? <span className="num">{post.replies.count}</span> : null}
        </BoardAction>
      ) : null}
      <BoardAction surface="postReply" aria-label={rocketWords(post.rockets.count)} aria-pressed={post.rockets.pressed} onClick={() => handlers.onRocket(post.id)}>
        <RocketIcon className="i" />
        {post.rockets.count ? <span className="num">{post.rockets.count}</span> : null}
      </BoardAction>
      <BoardAction surface="postShare" aria-label={post.shared ? "Link copied" : "Share"} data-on={String(post.shared)} onClick={() => handlers.onShare(post.id)}>
        {post.shared ? <SharedIcon className="i ok-in" /> : <ShareIcon className="i" form="desktop" />}
      </BoardAction>
    </>
  );
}
