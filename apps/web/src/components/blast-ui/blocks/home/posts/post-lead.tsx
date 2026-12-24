import type { ReactNode } from "react";

import type { ThesisAction, ThesisOpen } from "../../coin/ThesisPost.tsx";
import type { PostHandlers, PostView } from "./post.ts";
import { postMeta, thesisAction } from "./post-parts.ts";
import type { PostFrame } from "./PostParts.tsx";
import { RunDeed } from "./TradeRun.tsx";
import { SkeletonText } from "../../../Skeleton.tsx";
import thesis from "../../coin/ThesisPost.module.css";

/** When a thesis was, its action line, and what a press on it does: a run of trades opens its window, any other opens in place. */
export function postLead(post: PostView, handlers: PostHandlers, onTrades: (id: string) => void, frame: PostFrame): Readonly<{ time: ReactNode; action: ThesisAction | null; press: ThesisOpen }> {
  const { id, run, coin, open } = post;
  // The page on its way may hold an older trade of the run: its first day waits with its figures.
  const time = run?.total === "waiting" ? <SkeletonText>{post.ago}</SkeletonText> : postMeta(post);
  if (run && coin) return { time, action: { text: <RunDeed run={run} symbol={coin.symbol} /> }, press: { window: true, onOpen: () => onTrades(id), frame } };
  const action = thesisAction(post);
  return {
    time,
    action: action && { ...action, text: <span className={thesis.deed}>{action.text}</span> },
    press: { open, onOpen: () => handlers.onToggle(id), frame },
  };
}
