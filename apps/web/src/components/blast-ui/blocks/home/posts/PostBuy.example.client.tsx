"use client";

import { KitDefs } from "../../../kit/icons-coin.tsx";
import { usePresses } from "./example-posts-live.tsx";
import type { PostView } from "./post.ts";
import { PostBuy } from "./PostBuy.tsx";
import type { PostFrame } from "./PostParts.tsx";

/** A thesis's buy alone; a press shows it at work for a moment. */
export function PostBuyExample({ frame, post }: Readonly<{ frame: PostFrame; post: PostView }>) {
  const pressed = usePresses([post], {});
  return <><KitDefs /><PostBuy frame={frame} handlers={pressed.handlers} post={pressed.posts[0]!} /></>;
}
