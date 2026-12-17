"use client";

import { kitSlots } from "#web/components/blast-ui/kit/board-slots.ts";
import { BoardAction } from "#web/components/blast-ui/kit/BoardAction.tsx";
import clsx from "clsx";
import fadeCard from "../../../FadeCard.module.css";
import type { ReactNode, Ref } from "react";

import { EmptyState } from "../../../EmptyState.tsx";
import { HomeEmpty } from "../BlastGirlDance.tsx";
import { KitButton } from "../../../kit/KitButton.tsx";
import { SegTabs } from "../../../kit/Seg.tsx";
import controls from "../../../kit/Toolbar.module.css";
import { SkeletonRows } from "../../../kit/KitSkeleton.tsx";
import { DesktopPost } from "./DesktopPost.tsx";
import { PhonePost } from "./PhonePost.tsx";
import { CurveSignalCard } from "./CurveSignalCard.tsx";
import type { CurveSignal, PostHandlers, PostView, RailCall, RailTalk } from "./post.ts";
import { UpArrowIcon } from "./post-icons.tsx";
import { PostsRail } from "./PostsRail.tsx";
import styles from "./PostsPanel.module.css";

/** Signals mixes market snapshots into Latest. Top orders by rockets. */
export type PostsSort = "signals" | "latest" | "top";

const SORTS = [
  { value: "signals", label: "Signals" },
  { value: "latest", label: "Latest" },
  { value: "top", label: "Top" },
] as const;

export type PostsPanelProps = Readonly<{
  frame: "desktop" | "phone";
  view?: "list" | "grid";
  posts: readonly PostView[];
  signals?: readonly CurveSignal[];
  handlers: PostHandlers;
  /** The sort control's choice. */
  sort?: PostsSort;
  onSort?: (sort: PostsSort) => void;
  /** The new-posts pill's words ("4 new posts"); null hides it. */
  newPosts: string | null;
  onShowNew: () => void;
  /** Older posts exist: the "loading more" row shows under the list, and `moreRef` gets it to watch. */
  more: boolean;
  moreRef?: Ref<HTMLDivElement>;
  onLoadOlder?: (() => void) | null;
  /** The first page is on its way. */
  loading?: boolean;
  /** Said in place of the list when it has no posts ("No posts yet", "Posts did not load"). */
  empty?: string | null;
  onBrowse?: () => void;
  onRetry?: (() => void) | null;
  /** Desktop rail. */
  talk?: readonly RailTalk[];
  calls?: readonly RailCall[];
  onOpenCall?: (id: string) => void;
}>;

/**
 * The Posts tab's panel. Desktop: the feed (sort, new-posts pill, the cards, loading more) beside
 * the rail, as the board's `hp-cq` grid. Phone: the list's hidden heading, then the docked
 * new-posts pill over the list and the loading-more row, under the tab row.
 */
export function PostsPanel({ moreRef, ...props }: PostsPanelProps) {
  const { frame, posts, newPosts, onShowNew } = props;
  const grid = frame === "desktop" && props.view === "grid";
  const pill = newPosts ? (
    <BoardAction surface="newPosts" onClick={onShowNew}>
      <UpArrowIcon form={frame} />
      {newPosts}
    </BoardAction>
  ) : null;
  const list = <PostList {...props} grid={grid} />;
  const sort = props.onSort ? (
    <SegTabs aria-label="Sort posts" className={clsx(kitSlots.postSort, controls.control)} items={SORTS} onValueChange={props.onSort}
      value={props.sort ?? "latest"} />
  ) : null;
  const more = props.more && posts.length ? (
    props.onLoadOlder ? <KitButton block onClick={props.onLoadOlder} variant="text">Load older posts</KitButton>
      : <SkeletonRows count={2} label="Loading more posts" ref={moreRef} />
  ) : null;

  if (frame === "phone") {
    return (
      <>
        <h2 className="vh">Posts</h2>
        <div className={clsx("hp-list", styles.phoneList, fadeCard.surface)}>
          <div aria-label="Posts" role="tabpanel">
            {sort ? <div className={styles.phoneSort}>{sort}</div> : null}
            <div aria-live="polite" className="np-dock">{pill}</div>
            {list}
          </div>
          {more}
        </div>
      </>
    );
  }
  const head = (
    <div className="hp-head">
      {sort}
      <div aria-live="polite" className="np-slot">{pill}</div>
    </div>
  );
  return <DesktopPanel {...props} grid={grid} head={head} list={list} moreRows={more} />;
}

/** Once posts exist, reserve the rail so new highlights never reflow the feed mid-scroll. */
function DesktopPanel({ posts, signals, empty, calls, talk, onOpenCall, grid, head, list, moreRows }:
  PostsPanelProps & Readonly<{ grid: boolean; head: ReactNode; list: ReactNode; moreRows: ReactNode }>) {
  const standalone = empty && !posts.length && !signals?.length && !calls?.length && !talk?.length;
  return (
    <div aria-label="Posts" className={styles.panel} role="tabpanel">
      <div className="hp-cq">
        <div className={clsx("hp-wrap", standalone && styles.standalone)}>
          {head}
          {/* The list's rows share one matte surface, as Home's lanes do; the grid's cards keep their own. */}
          <div className="hp-feed">
            {grid || !(posts.length || signals?.length) ? list : <div className={clsx("hp-list", styles.feedList, fadeCard.surface)}>{list}</div>}
            {moreRows}
          </div>
          {standalone ? null : <PostsRail calls={calls ?? []} onOpenCall={onOpenCall ?? (() => undefined)} talk={talk ?? []} />}
        </div>
      </div>
    </div>
  );
}

function PostList({ frame, grid, posts, signals = [], handlers, loading, empty, onRetry, onBrowse }: PostsPanelProps & Readonly<{ grid: boolean }>) {
  if (posts.length || signals.length) {
    return (
      <div className={clsx("hp-grid", grid && styles.grid)}>
        {postCards(frame, posts, signals, handlers)}
        {onRetry ? <KitButton onClick={onRetry} size="sm">Retry posts</KitButton> : null}
      </div>
    );
  }
  if (loading) return <SkeletonRows count={4} label="Loading posts" />;
  if (!empty) return null;
  if (onRetry) return <EmptyState action={<KitButton onClick={onRetry} size="lg">Retry</KitButton>} role="alert" title={empty} />;
  return <HomeEmpty title={empty} action={onBrowse && <KitButton onClick={onBrowse} size="lg" variant="primary">Browse launches</KitButton>}>
    Open a coin to see what traders are saying.
  </HomeEmpty>;
}

function postCards(frame: PostsPanelProps["frame"], posts: readonly PostView[], signals: readonly CurveSignal[], handlers: PostHandlers) {
  const Post = frame === "desktop" ? DesktopPost : PhonePost;
  const cards: ReactNode[] = [];
  let next = 0;
  const addSignal = () => {
    const signal = signals[next++];
    if (signal) cards.push(<CurveSignalCard frame={frame} handlers={handlers} key={signal.id} signal={signal} />);
  };
  // Never split an expanded run of trades with a market snapshot.
  for (let i = 0; i < posts.length;) {
    addSignal();
    const group = posts[i]!.moreTrades;
    const end = i + 1 + (group?.open ? group.count : 0);
    while (i < end) {
      const post = posts[i++]!;
      cards.push(<Post handlers={handlers} key={post.id} post={post} />);
    }
  }
  while (next < signals.length) addSignal();
  return cards;
}
