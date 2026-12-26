"use client";

import { BoardAction } from "#web/components/blast-ui/kit/BoardAction.tsx";

import { AvatarBall } from "../../../kit/AvatarBall.tsx";
import { ThesisPost } from "../../coin/ThesisPost.tsx";
import { CheckIcon, ReplyIcon, RocketIcon, ShareIcon } from "../../../Icons.tsx";
import { isCoinCard, rocketWords, replyWords, type PostHandlers, type PostView } from "./post.ts";
import { PostArt } from "./PostArt.tsx";
import { postLead } from "./post-lead.tsx";
import { PostBuy } from "./PostBuy.tsx";
import { CoinWell } from "./PostParts.tsx";
import { PostRepliesRegion } from "./PostRepliesRegion.tsx";

/**
 * One desktop thesis on Home (`ThesisPost` with Home's live coin well): who and when, what they did
 * and say (a press opens it in full, with the replies, or lists a run's trades), the coin well with
 * its live figures and curve, then reply, rocket and share beside the one-tap buy.
 */
export function DesktopPost({ post, handlers, onTrades }: Readonly<{ post: PostView; handlers: PostHandlers; onTrades: (id: string) => void }>) {
  const { author } = post;
  const { time, action, press } = postLead(post, handlers, onTrades, "desktop");
  return (
    <ThesisPost
      rowId={post.id} coin={post.coin?.symbol} fresh={post.fresh}
      avatar={author.kind === "team" ? <PostArt logo={author.logo} symbol={author.symbol} toneKey={author.toneKey} />
        : <AvatarBall decorative name={author.name} src={author.avatar} tone={author.tone} toneKey={author.toneKey} />}
      author={author.name} verified={author.verified} time={time}
      action={action} body={post.text} press={press}
      well={post.coin ? <CoinWell coin={post.coin} frame="desktop" named={isCoinCard(post)} /> : null}
      actions={<PostActions handlers={handlers} post={post} />}
      buy={<PostBuy frame="desktop" handlers={handlers} post={post} />}
      after={post.open && post.replies ? <PostRepliesRegion form="desktop" handlers={handlers} id={post.id} replies={post.replies} /> : null}
    />
  );
}

/** Reply, rocket and share; a count shows only once there is one. Nobody wrote a run of trades, so it has no rocket. */
function PostActions({ post, handlers }: Readonly<{ post: PostView; handlers: PostHandlers }>) {
  return (
    <>
      {post.replies ? (
        <BoardAction surface="postReply" aria-expanded={post.open} aria-label={replyWords(post.replies.count)} onClick={() => handlers.onToggle(post.id)}>
          <ReplyIcon className="i" />
          {post.replies.count ? <span className="num">{post.replies.count}</span> : null}
        </BoardAction>
      ) : null}
      {post.run ? null : (
        <BoardAction surface="postReply" aria-label={rocketWords(post.rockets.count)} aria-pressed={post.rockets.pressed} onClick={() => handlers.onRocket(post.id)}>
          <RocketIcon className="i" />
          {post.rockets.count ? <span className="num">{post.rockets.count}</span> : null}
        </BoardAction>
      )}
      <BoardAction surface="postShare" aria-label={post.shared ? "Link copied" : "Share"} data-on={String(post.shared)} onClick={() => handlers.onShare(post.id)}>
        {post.shared ? <CheckIcon className="i ok-in" /> : <ShareIcon className="i" />}
      </BoardAction>
    </>
  );
}
