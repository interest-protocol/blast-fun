"use client";

import { BoardAction } from "#web/components/blast-ui/kit/BoardAction.tsx";
import clsx from "clsx";
import fadeCard from "../../../FadeCard.module.css";
import { useState, type ReactNode, type Ref } from "react";

import { EmptyState } from "../../../EmptyState.tsx";
import { HomeEmpty } from "../BlastGirlDance.tsx";
import { KitButton } from "../../../kit/KitButton.tsx";
import { SkeletonBox, SkeletonText } from "../../../Skeleton.tsx";
import { ThesisPost } from "../../coin/ThesisPost.tsx";
import { DesktopPost } from "./DesktopPost.tsx";
import { PhonePost } from "./PhonePost.tsx";
import { pressedRun, type PostHandlers, type PostView, type RailCoin } from "./post.ts";
import { UpArrowIcon } from "./post-icons.tsx";
import { PostsRail } from "./PostsRail.tsx";
import { TradesWindow } from "./TradeRun.tsx";
import thesis from "../../coin/ThesisPost.module.css";
import styles from "./PostsPanel.module.css";

export type PostsPanelProps = Readonly<{
  frame: "desktop" | "phone";
  view?: "list" | "grid";
  posts: readonly PostView[];
  handlers: PostHandlers;
  /** The new-theses pill's words ("4 new theses"); null hides it. */
  newPosts: string | null;
  onShowNew: () => void;
  /** Older theses exist: the "loading more" row shows under the list, and `moreRef` gets it to watch. */
  more: boolean;
  moreRef?: Ref<HTMLDivElement>;
  onLoadOlder?: (() => void) | null;
  /** The screen's clock, for the ages in the trades window. */
  now: number;
  /** The first page is on its way. */
  loading?: boolean;
  /** Said in place of the list when it has no theses ("No theses yet", "Theses did not load"). */
  empty?: string | null;
  onRetry?: (() => void) | null;
  /** Desktop rail: the most traded coins on Launches. */
  traded?: readonly RailCoin[];
}>;

/**
 * The Theses tab's panel, newest first. Desktop: the feed (new-theses pill, the rows, loading more)
 * filling the width beside the rail, as the board's `hp-cq` grid. Phone: the list's hidden heading,
 * then the docked new-theses pill over the list and the loading-more row, under the tab row.
 */
export function PostsPanel({ moreRef, ...props }: PostsPanelProps) {
  const { frame, newPosts, onShowNew, posts, handlers, now } = props;
  // The run that was pressed; it keeps its rows while its window closes.
  const [trades, setTrades] = useState<Readonly<{ run?: PostView; open: boolean }>>({ open: false });
  const grid = frame === "desktop" && props.view === "grid";
  const pill = newPosts ? (
    <BoardAction surface="newPosts" onClick={onShowNew}>
      <UpArrowIcon form={frame} />
      {newPosts}
    </BoardAction>
  ) : null;
  const list = <PostList {...props} grid={grid} onTrades={(id) => setTrades({ run: posts.find((post) => post.id === id), open: true })} />;
  const tradesWindow = <TradesWindow frame={frame} handlers={handlers} now={now} open={trades.open} post={trades.run && pressedRun(posts, trades.run)}
    onClose={() => setTrades(({ run }) => ({ run, open: false }))} />;
  const more = props.more ? (
    props.onLoadOlder ? <KitButton block onClick={props.onLoadOlder} variant="text">Load older theses</KitButton>
      : <PostPlaceholders grid={grid} count={2} label="Loading more theses" more ref={moreRef} />
  ) : null;

  if (frame === "phone") {
    return (
      <>
        <h2 className="vh">Theses</h2>
        <div className={clsx("hp-list", styles.phoneList, thesis.flat)}>
          <div aria-label="Theses" role="tabpanel">
            <div aria-live="polite" className="np-dock">{pill}</div>
            {list}
          </div>
          {more}
        </div>
        {tradesWindow}
      </>
    );
  }
  const dock = <div aria-live="polite" className={clsx("np-dock", styles.deskDock)}>{pill}</div>;
  return <>
    <DesktopPanel {...props} dock={dock} grid={grid} list={list} moreRows={more} />
    {tradesWindow}
  </>;
}

/** Once theses exist, reserve the rail so new highlights never reflow the feed mid-scroll. */
function DesktopPanel({ posts, loading, empty, traded, grid, dock, list, moreRows }:
  PostsPanelProps & Readonly<{ grid: boolean; dock: ReactNode; list: ReactNode; moreRows: ReactNode }>) {
  const standalone = empty && !posts.length && !traded?.length;
  return (
    <div aria-label="Theses" className={styles.panel} role="tabpanel">
      <div className="hp-cq">
        <div className={clsx("hp-wrap", standalone && styles.standalone)}>
          {/* The list's rows share one matte surface, as Home's lanes do; the grid's cards keep their own. */}
          <div className="hp-feed">
            {dock}
            {grid || (!posts.length && !loading) ? list : <div className={clsx("hp-list", styles.feedList, thesis.flat, fadeCard.surface)}>{list}</div>}
            {moreRows}
          </div>
          {standalone ? null : <PostsRail traded={traded ?? []} />}
        </div>
      </div>
    </div>
  );
}

function PostList({ frame, grid, posts, handlers, onTrades, loading, empty, onRetry }: PostsPanelProps & Readonly<{ grid: boolean; onTrades: (id: string) => void }>) {
  if (posts.length) {
    const Post = frame === "desktop" ? DesktopPost : PhonePost;
    return (
      <div className={clsx("hp-grid", grid && [styles.grid, thesis.tiles])}>
        {posts.map((post) => <Post handlers={handlers} key={post.id} onTrades={onTrades} post={post} />)}
        {onRetry ? <KitButton onClick={onRetry} size="sm">Retry theses</KitButton> : null}
      </div>
    );
  }
  if (loading) return <PostPlaceholders grid={grid} count={4} label="Loading theses" />;
  if (!empty) return null;
  if (onRetry) return <EmptyState action={<KitButton onClick={onRetry} size="lg">Retry</KitButton>} role="alert" title={empty} />;
  return <HomeEmpty title={empty} />;
}

function PostPlaceholders({ grid, count, label, more, ref }: Readonly<{
  grid: boolean; count: number; label: string;
  /** They follow the cards, in the same columns. */
  more?: boolean;
  ref?: Ref<HTMLDivElement>;
}>) {
  return (
    <div aria-busy="true" aria-label={label} className={clsx(more && styles.more)} ref={ref} role="status">
      <div aria-hidden="true" className={clsx("hp-grid", grid && [styles.grid, thesis.tiles])}>
        {Array.from({ length: count }, (_, index) => (
          <ThesisPost key={index}
            avatar={<SkeletonBox className={styles.avatar} round />}
            author={<SkeletonText>Trader name</SkeletonText>}
            time={<SkeletonText>5m</SkeletonText>}
            action={{ text: <SkeletonText>Bought a position</SkeletonText> }}
            well={<SkeletonBox className={styles.well} />}
            actions={<SkeletonBox className={styles.actions} />}
            buy={<SkeletonBox className={styles.buy} />}
          />
        ))}
      </div>
    </div>
  );
}
