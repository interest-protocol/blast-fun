"use client";

import type { PostView } from "./post.ts";
import { CoinWell, Evidence } from "./PostParts.tsx";

/** A thesis's Home parts by hand: the live coin well, then what the trades say. */
export function PartsCard({ frame, post }: Readonly<{ frame: "desktop" | "phone"; post: PostView }>) {
  return (
    <div className="hp-main">
      {post.coin ? <CoinWell coin={post.coin} frame={frame} /> : null}
      <Evidence down="6 sells" up="8 buys" />
    </div>
  );
}
