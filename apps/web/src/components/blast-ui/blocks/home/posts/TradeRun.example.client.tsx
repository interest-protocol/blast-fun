"use client";

import { useState } from "react";

import { KitDefs } from "../../../kit/icons-coin.tsx";
import { DesktopPost } from "./DesktopPost.tsx";
import { EXAMPLE_NOW } from "./example-posts.ts";
import { usePresses } from "./example-posts-live.tsx";
import type { PostView } from "./post.ts";
import { TradesWindow } from "./TradeRun.tsx";

/** A run's window, open; a press on the card opens it again. */
export function TradesWindowExample({ post }: Readonly<{ post: PostView }>) {
  const pressed = usePresses([post], {});
  const [open, setOpen] = useState(true);
  return (
    <>
      <KitDefs />
      <DesktopPost handlers={pressed.handlers} onTrades={() => setOpen(true)} post={pressed.posts[0]!} />
      <TradesWindow frame="desktop" handlers={pressed.handlers} now={EXAMPLE_NOW} onClose={() => setOpen(false)} open={open} post={pressed.posts[0]} />
    </>
  );
}
