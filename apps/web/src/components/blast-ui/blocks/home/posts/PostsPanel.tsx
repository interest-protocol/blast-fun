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
import type { PostHandlers, PostView, RailCoin } from "./post.ts";
import { UpArrowIcon } from "./post-icons.tsx";
import { PostsRail } from "./PostsRail.tsx";
import thesis from "../../coin/ThesisPost.module.css";
import styles from "./PostsPanel.module.css";

/** Latest is newest first. Top orders by rockets. */
export type PostsSort = "latest" | "top";

const SORTS = [
  { value: "latest", label: "Latest" },
  { value: "top", label: "Top" },
] as const;

export type PostsPanelProps = Readonly<{
  frame: "desktop" | "phone";
  view?: "list" | "grid";
  posts: readonly PostView[];
  handlers: PostHandlers;
  /** The sort control's choice. */
  sort?: PostsSort;
  onSort?: (sort: PostsSort) => void;
  /** The new-theses pill's words ("4 new theses"); null hides it. */
  newPosts: string | null;
  onShowNew: () => void;
  /** Older theses exist: the "loading more" row shows under the list, and `moreRef` gets it to watch. */
  more: boolean;
  moreRef?: Ref<HTMLDivElement>;
  onLoadOlder?: (() => void) | null;
  /** The first page is on its way. */
  loading?: boolean;
  /** Said in place of the list when it has no theses ("No theses yet", "Theses did not load"). */
  empty?: string | null;
  onBrowse?: () => void;
  onRetry?: (() => void) | null;
  /** Desktop rail: the most traded coins on Launches. */
  traded?: readonly RailCoin[];
}>;

/**
 * The Theses tab's panel. Desktop: the feed (sort, new-posts pill, the cards, loading more) beside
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
    <SegTabs aria-label="Sort theses" className={clsx(kitSlots.postSort, controls.control)} items={SORTS} onValueChange={props.onSort}
      value={props.sort ?? "latest"} />
  ) : null;
  const more = props.more && posts.length ? (
    props.onLoadOlder ? <KitButton block onClick={props.onLoadOlder} variant="text">Load older theses</KitButton>
      : <SkeletonRows count={2} label="Loading more theses" ref={moreRef} />
  ) : null;

  if (frame === "phone") {
    return (
      <>
        <h2 className="vh">Theses</h2>
        <div className={clsx("hp-list", styles.phoneList, thesis.flat, fadeCard.surface)}>
          <div aria-label="Theses" role="tabpanel">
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

/** Once theses exist, reserve the rail so new highlights never reflow the feed mid-scroll. */
function DesktopPanel({ posts, empty, traded, grid, head, list, moreRows }:
  PostsPanelProps & Readonly<{ grid: boolean; head: ReactNode; list: ReactNode; moreRows: ReactNode }>) {
  const standalone = empty && !posts.length && !traded?.length;
  return (
    <div aria-label="Theses" className={styles.panel} role="tabpanel">
      <div className="hp-cq">
        <div className={clsx("hp-wrap", standalone && styles.standalone)}>
          {head}
          {/* The list's rows share one matte surface, as Home's lanes do; the grid's cards keep their own. */}
          <div className="hp-feed">
            {grid || !posts.length ? list : <div className={clsx("hp-list", styles.feedList, thesis.flat, fadeCard.surface)}>{list}</div>}
            {moreRows}
          </div>
          {standalone ? null : <PostsRail traded={traded ?? []} />}
        </div>
      </div>
    </div>
  );
}

function PostList({ frame, grid, posts, handlers, loading, empty, onRetry, onBrowse }: PostsPanelProps & Readonly<{ grid: boolean }>) {
  if (posts.length) {
    return (
      <div className={clsx("hp-grid", grid && styles.grid)}>
        {postCards(frame, posts, handlers)}
        {onRetry ? <KitButton onClick={onRetry} size="sm">Retry theses</KitButton> : null}
      </div>
    );
  }
  if (loading) return <SkeletonRows count={4} label="Loading theses" />;
  if (!empty) return null;
  if (onRetry) return <EmptyState action={<KitButton onClick={onRetry} size="lg">Retry</KitButton>} role="alert" title={empty} />;
  return <HomeEmpty title={empty} action={onBrowse && <KitButton onClick={onBrowse} size="lg" variant="primary">Browse launches</KitButton>}>
    Open a coin to see what traders are saying.
  </HomeEmpty>;
}

function postCards(frame: PostsPanelProps["frame"], posts: readonly PostView[], handlers: PostHandlers) {
  const Post = frame === "desktop" ? DesktopPost : PhonePost;
  return posts.map((post) => <Post handlers={handlers} key={post.id} post={post} />);
}
