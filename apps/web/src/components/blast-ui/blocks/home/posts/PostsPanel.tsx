"use client";

import { BoardAction } from "#web/components/blast-ui/kit/BoardAction.tsx";
import { useState, type ReactNode, type Ref } from "react";

import { EmptyState } from "../../../EmptyState.tsx";
import { HomeEmpty } from "../BlastGirlDance.tsx";
import { KitButton } from "../../../kit/KitButton.tsx";
import { DesktopPost } from "./DesktopPost.tsx";
import { PhonePost } from "./PhonePost.tsx";
import { ArrowUpIcon } from "../../../Icons.tsx";
import { pressedRun, type PostHandlers, type PostView, type RailCoin } from "./post.ts";
import { PostPlaceholders, PostRows, PostsFrame } from "./PostsFrame.tsx";
import { TradesWindow } from "./TradeRun.tsx";

export type PostsPanelProps = Readonly<{
  frame: "desktop" | "phone";
  view?: "list" | "grid";
  /** People's theses, over the trades; the trades wait for them (`ready`), so they never push down what is being read. */
  theses?: Readonly<{ list: ReactNode; ready: boolean }>;
  /** The trades, and the words people put on them. */
  posts: readonly PostView[];
  handlers: PostHandlers;
  /** The new-trades pill's words ("4 new trades"); null hides it. */
  newPosts: string | null;
  onShowNew: () => void;
  /** Older trades exist: the "loading more" row shows under the list, and `moreRef` gets it to watch. */
  more: boolean;
  moreRef?: Ref<HTMLDivElement>;
  onLoadOlder?: (() => void) | null;
  /** The screen's clock: which day of the trades window is today. */
  now: number;
  /** The first page is on its way. */
  loading?: boolean;
  /** Said in place of the list when it has no trades ("No trades yet", "Trades did not load"). */
  empty?: string | null;
  onRetry?: (() => void) | null;
  /** Desktop rail: the most traded coins on Launches. */
  traded?: readonly RailCoin[];
}>;

/** The Theses tab's panel: people's theses, then the trades newest first, their new-trades pill and loading more. */
export function PostsPanel({ moreRef, ...props }: PostsPanelProps) {
  const { frame, newPosts, onShowNew, posts, handlers, now, theses } = props;
  const waits = theses !== undefined && !theses.ready;
  const tradesWindow = useTradesWindow(posts);
  const grid = frame === "desktop" && props.view === "grid";
  const pill = newPosts && !waits ? (
    <BoardAction surface="newPosts" onClick={onShowNew}>
      <ArrowUpIcon strokeWidth={2.2} />
      {newPosts}
    </BoardAction>
  ) : null;
  const more = props.more && !waits ? <OlderTrades grid={grid} moreRef={moreRef} onLoadOlder={props.onLoadOlder} /> : null;

  return <>
    <PostsFrame frame={frame} grid={grid} bare={!posts.length && !props.loading} more={more} pill={pill} theses={theses?.list}
      standalone={Boolean(!theses && props.empty && !posts.length && !props.traded?.length)} traded={props.traded}>
      {waits ? null : <PostList {...props} grid={grid} onTrades={tradesWindow.show} />}
    </PostsFrame>
    <TradesWindow frame={frame} handlers={handlers} now={now} open={tradesWindow.open} post={tradesWindow.post} onClose={tradesWindow.close} />
  </>;
}

const lengthOf = (post: PostView | undefined) => post?.run?.trades.length ?? 0;

/** The run that was pressed, with every trade that joined it since; it keeps its rows while its window closes. */
function useTradesWindow(posts: readonly PostView[]) {
  const [trades, setTrades] = useState<Readonly<{ run?: PostView; open: boolean }>>({ open: false });
  const run = trades.run && pressedRun(posts, trades.run);
  if (run && lengthOf(run) > lengthOf(trades.run)) setTrades({ ...trades, run });
  return {
    post: run, open: trades.open,
    show: (id: string) => setTrades({ run: posts.find((post) => post.id === id), open: true }),
    close: () => setTrades(({ run }) => ({ run, open: false })),
  };
}

function OlderTrades({ grid, moreRef, onLoadOlder }: Pick<PostsPanelProps, "moreRef" | "onLoadOlder"> & Readonly<{ grid: boolean }>) {
  if (onLoadOlder) return <KitButton block onClick={onLoadOlder} variant="text">Load older trades</KitButton>;
  return <PostPlaceholders grid={grid} count={2} label="Loading more trades" ref={moreRef} />;
}

function PostList({ frame, grid, posts, handlers, onTrades, loading, empty, onRetry }: PostsPanelProps & Readonly<{ grid: boolean; onTrades: (id: string) => void }>) {
  if (posts.length) {
    const Post = frame === "desktop" ? DesktopPost : PhonePost;
    return (
      <PostRows grid={grid}>
        {posts.map((post) => <Post handlers={handlers} key={post.id} onTrades={onTrades} post={post} />)}
        {onRetry ? <KitButton onClick={onRetry} size="sm">Retry trades</KitButton> : null}
      </PostRows>
    );
  }
  if (loading) return <PostPlaceholders grid={grid} count={4} label="Loading trades" />;
  if (!empty) return null;
  if (onRetry) return <EmptyState action={<KitButton onClick={onRetry} size="lg">Try again</KitButton>} role="alert" title={empty} />;
  return <HomeEmpty title={empty} />;
}
