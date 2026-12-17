"use client";

import { ReplyIcon, RocketIcon, ShareIcon } from "./post-icons.tsx";
import type { PostView } from "./post.ts";
import { CoinWell, Evidence, PostBody, PostFooter } from "./PostParts.tsx";

/** One post's parts, put together by hand: the headline and words, the well, the last line. */
export function PartsCard({ frame, post }: Readonly<{ frame: "desktop" | "phone"; post: PostView }>) {
  return (
    <div className="hp-main">
      <PostBody frame={frame} post={post} onToggle={() => undefined} />
      {post.coin ? <CoinWell coin={post.coin} frame={frame} /> : null}
      <PostFooter lead={<Evidence down="6 sells" up="8 buys" />} actions={(
        <>
          <span className="hp-n hp-rk"><ReplyIcon className="i" /></span>
          <span className="hp-n hp-rk"><RocketIcon className="i" /></span>
          <span className="hp-n hp-rk"><ShareIcon className="i" form={frame} /></span>
        </>
      )} buy={null} />
    </div>
  );
}
