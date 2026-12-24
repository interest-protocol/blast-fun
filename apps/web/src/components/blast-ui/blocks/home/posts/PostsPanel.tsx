"use client";

import { BoardAction } from "#web/components/blast-ui/kit/BoardAction.tsx";
import clsx from "clsx";
import { useState, type Ref } from "react";

import { EmptyState } from "../../../EmptyState.tsx";
import { HomeEmpty } from "../BlastGirlDance.tsx";
import { KitButton } from "../../../kit/KitButton.tsx";
import { DesktopPost } from "./DesktopPost.tsx";
import { PhonePost } from "./PhonePost.tsx";
import { ArrowUpIcon } from "../../../Icons.tsx";
import { pressedRun, type PostHandlers, type PostView, type RailCoin } from "./post.ts";
import { PostPlaceholders, PostsFrame } from "./PostsFrame.tsx";
import { TradesWindow } from "./TradeRun.tsx";
import thesis from "../../coin/ThesisPost.module.css";
import styles from "./PostsPanel.module.css";

export type PostsPanelProps = Readonly<{
  frame: "desktop" | "phone";
  view?: "list" | "grid";
  posts: readonly PostView[];
  handlers: PostHandlers;
  /** The new-updates pill's words ("4 new updates"); null hides it. */
  newPosts: string | null;
  onShowNew: () => void;
  /** Older activity exists: the "loading more" row shows under the list, and `moreRef` gets it to watch. */
  more: boolean;
  moreRef?: Ref<HTMLDivElement>;
  onLoadOlder?: (() => void) | null;
  /** The screen's clock: which day of the trades window is today. */
  now: number;
  /** The first page is on its way. */
  loading?: boolean;
  /** Said in place of the list when it is empty ("No activity yet", "Activity did not load"). */
  empty?: string | null;
  onRetry?: (() => void) | null;
  /** Desktop rail: the most traded coins on Launches. */
  traded?: readonly RailCoin[];
}>;

/** The Activity tab's panel, newest first: the new-updates pill, the list, and loading more. */
export function PostsPanel({ moreRef, ...props }: PostsPanelProps) {
  const { frame, newPosts, onShowNew, posts, handlers, now } = props;
  // The run that was pressed, with every trade that joined it since; it keeps its rows while its window closes.
  const [trades, setTrades] = useState<Readonly<{ run?: PostView; open: boolean }>>({ open: false });
  const run = trades.run && pressedRun(posts, trades.run);
  if (run && lengthOf(run) > lengthOf(trades.run)) setTrades({ ...trades, run });
  const grid = frame === "desktop" && props.view === "grid";
  const pill = newPosts ? (
    <BoardAction surface="newPosts" onClick={onShowNew}>
      <ArrowUpIcon strokeWidth={2.2} />
      {newPosts}
    </BoardAction>
  ) : null;
  const more = props.more ? (
    props.onLoadOlder ? <KitButton block onClick={props.onLoadOlder} variant="text">Load older activity</KitButton>
      : <PostPlaceholders grid={grid} count={2} label="Loading more activity" ref={moreRef} />
  ) : null;

  return <>
    <PostsFrame frame={frame} grid={grid} bare={!posts.length && !props.loading} more={more} pill={pill}
      standalone={Boolean(props.empty && !posts.length && !props.traded?.length)} traded={props.traded}>
      <PostList {...props} grid={grid} onTrades={(id) => setTrades({ run: posts.find((post) => post.id === id), open: true })} />
    </PostsFrame>
    <TradesWindow frame={frame} handlers={handlers} now={now} open={trades.open} post={run}
      onClose={() => setTrades(({ run }) => ({ run, open: false }))} />
  </>;
}

const lengthOf = (post: PostView | undefined) => post?.run?.trades.length ?? 0;

function PostList({ frame, grid, posts, handlers, onTrades, loading, empty, onRetry }: PostsPanelProps & Readonly<{ grid: boolean; onTrades: (id: string) => void }>) {
  if (posts.length) {
    const Post = frame === "desktop" ? DesktopPost : PhonePost;
    return (
      <div className={clsx("hp-grid", grid && [styles.grid, thesis.tiles])}>
        {posts.map((post) => <Post handlers={handlers} key={post.id} onTrades={onTrades} post={post} />)}
        {onRetry ? <KitButton onClick={onRetry} size="sm">Retry activity</KitButton> : null}
      </div>
    );
  }
  if (loading) return <PostPlaceholders grid={grid} count={4} label="Loading activity" />;
  if (!empty) return null;
  if (onRetry) return <EmptyState action={<KitButton onClick={onRetry} size="lg">Retry</KitButton>} role="alert" title={empty} />;
  return <HomeEmpty title={empty} />;
}
