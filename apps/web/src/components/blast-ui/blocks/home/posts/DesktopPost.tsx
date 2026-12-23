"use client";

import { BoardAction } from "#web/components/blast-ui/kit/BoardAction.tsx";

import { AvatarBall } from "../../../kit/AvatarBall.tsx";
import { useCardSell } from "../portfolio/PortfolioSell.tsx";
import { QuickBuy } from "../../../kit/QuickBuy.tsx";
import { ThesisPost } from "../../coin/ThesisPost.tsx";
import { ReplyIcon, RocketIcon, ShareIcon, SharedIcon } from "./post-icons.tsx";
import { rocketWords, replyWords, type PostHandlers, type PostView } from "./post.ts";
import { PostArt } from "./PostArt.tsx";
import { postMeta, thesisAction } from "./post-parts.ts";
import { CoinWell } from "./PostParts.tsx";
import { TradeDisclosure } from "./TradeDisclosure.tsx";
import { PostRepliesRegion } from "./PostRepliesRegion.tsx";

/**
 * One desktop thesis on Home (`ThesisPost` with Home's live coin well): who and when, what they did
 * and say (a press opens it in full, with the replies), the coin well with its live figures and
 * curve, what the trades say, then reply, rocket and share beside the one-tap buy.
 */
export function DesktopPost({ post, handlers }: Readonly<{ post: PostView; handlers: PostHandlers }>) {
  const { author } = post;
  const sell = useCardSell(post.coin?.name ?? "", post.quickSell, false);
  return (
    <ThesisPost
      rowId={post.id} coin={post.coin?.symbol} fresh={post.fresh}
      avatar={author.kind === "team" ? <PostArt logo={author.logo} symbol={author.symbol} />
        : <AvatarBall decorative name={author.name} src={author.avatar} tone={author.tone} toneKey={author.toneKey} />}
      author={author.name} verified={author.verified} time={postMeta(post)}
      action={thesisAction(post)} body={post.text}
      press={{ open: post.open, onOpen: () => handlers.onToggle(post.id), frame: "desktop" }}
      well={post.coin ? <CoinWell coin={post.coin} frame="desktop" /> : null}
      lead={<TradeDisclosure handlers={handlers} post={post} />}
      actions={<PostActions handlers={handlers} post={post} />}
      buy={post.quickBuy ? <>
        {sell}
        <QuickBuy amount={post.quickBuy.amount} coin={post.quickBuy.coin} routed={post.quickBuy.routed} busy={post.quickBuy.busy} disabled={post.quickBuy.disabled} form="desktop" label={post.quickBuy.label}
          onClick={(event) => handlers.onBuy(post.id, event.shiftKey)} signs={post.quickBuy.signs} tip={post.quickBuy.tip} />
      </> : null}
      after={post.open && post.replies ? <PostRepliesRegion form="desktop" handlers={handlers} id={post.id} replies={post.replies} /> : null}
    />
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
