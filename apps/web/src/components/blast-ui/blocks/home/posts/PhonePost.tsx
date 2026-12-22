"use client";

import { BoardAction } from "#web/components/blast-ui/kit/BoardAction.tsx";

import { AvatarBall } from "../../../kit/AvatarBall.tsx";
import { useCardSell } from "../portfolio/PortfolioSell.tsx";
import { QuickBuy } from "../../../kit/QuickBuy.tsx";
import { ThesisPost } from "../../coin/ThesisPost.tsx";
import { Tile } from "../../../kit/Tile.tsx";
import { ReplyIcon, RocketIcon, ShareIcon, SharedIcon } from "./post-icons.tsx";
import { rocketWords, replyWords, type PostHandlers, type PostView } from "./post.ts";
import { postMeta, thesisAction, tileTint } from "./post-parts.ts";
import { CoinWell } from "./PostParts.tsx";
import { TradeDisclosure } from "./TradeDisclosure.tsx";
import { PostRepliesRegion } from "./PostRepliesRegion.tsx";

/**
 * One phone thesis on Home, in the desktop's order (`ThesisPost` with Home's live coin well): who
 * and when, what they did and say (a press opens it with the replies), the coin well, what the
 * trades say, then reply, rocket and share beside the one-tap buy.
 */
export function PhonePost({ post, handlers }: Readonly<{ post: PostView; handlers: PostHandlers }>) {
  const { author } = post;
  const sell = useCardSell(post.coin?.name ?? "", post.quickSell, false);
  return (
    <ThesisPost
      rowId={post.id} coin={post.coin?.symbol} fresh={post.fresh}
      avatar={author.kind === "team" ? <Tile decorative src={author.logo} symbol={author.symbol} tone={tileTint(author.tone)} toneKey={author.toneKey} />
        : <AvatarBall decorative name={author.name} src={author.avatar} tone={author.tone} toneKey={author.toneKey} />}
      author={author.name} verified={author.verified} time={postMeta(post)}
      action={thesisAction(post)} body={post.text}
      press={{ open: post.open, onOpen: () => handlers.onToggle(post.id), frame: "phone" }}
      well={post.coin ? <CoinWell coin={post.coin} frame="phone" /> : null}
      lead={<TradeDisclosure handlers={handlers} post={post} />}
      actions={<PhoneActions handlers={handlers} post={post} />}
      buy={post.quickBuy ? <>
        {sell}
        <QuickBuy amount={post.quickBuy.amount} coin={post.quickBuy.coin} routed={post.quickBuy.routed} busy={post.quickBuy.busy} disabled={post.quickBuy.disabled} form="phone-post"
          label={post.quickBuy.label} onClick={() => handlers.onBuy(post.id)} signs={post.quickBuy.signs} />
      </> : null}
      after={post.open && post.replies ? <PostRepliesRegion form="phone" handlers={handlers} id={post.id} replies={post.replies} /> : null}
    />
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
