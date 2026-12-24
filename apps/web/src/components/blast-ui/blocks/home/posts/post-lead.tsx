import type { ThesisAction, ThesisOpen } from "../../coin/ThesisPost.tsx";
import type { PostHandlers, PostView } from "./post.ts";
import { thesisAction } from "./post-parts.ts";
import type { PostFrame } from "./PostParts.tsx";
import { RunDeed } from "./TradeRun.tsx";
import thesis from "../../coin/ThesisPost.module.css";

/** A thesis's action line and what a press on it does: a run of trades opens its window, any other opens in place. */
export function postLead(post: PostView, handlers: PostHandlers, onTrades: (id: string) => void, frame: PostFrame): Readonly<{ action: ThesisAction | null; press: ThesisOpen }> {
  const { id, run, coin, open } = post;
  if (run && coin) return { action: { text: <RunDeed run={run} symbol={coin.symbol} /> }, press: { window: true, onOpen: () => onTrades(id), frame } };
  const action = thesisAction(post);
  return {
    action: action && { ...action, text: <span className={thesis.deed}>{action.text}</span> },
    press: { open, onOpen: () => handlers.onToggle(id), frame },
  };
}
