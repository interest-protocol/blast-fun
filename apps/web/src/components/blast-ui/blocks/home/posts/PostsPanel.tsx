"use client";

import { kitSlots } from "#web/components/blast-ui/kit/board-slots.ts";
import { BoardAction } from "#web/components/blast-ui/kit/BoardAction.tsx";
import clsx from "clsx";
import fadeCard from "../../../FadeCard.module.css";
import type { ReactNode, Ref } from "react";

import { KitButton } from "../../../kit/KitButton.tsx";
import { SegTabs } from "../../../kit/Seg.tsx";
import { SkeletonRows } from "../../../kit/KitSkeleton.tsx";
import { DesktopPost } from "./DesktopPost.tsx";
import { PhonePost } from "./PhonePost.tsx";
import type { PostHandlers, PostView, RailCall, RailTalk } from "./post.ts";
import { UpArrowIcon } from "./post-icons.tsx";
import { PostsRail } from "./PostsRail.tsx";
import styles from "./PostsPanel.module.css";

/** The post sort: newest first, or the most rockets first. */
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
  /** The new-posts pill's words ("4 new posts"); null hides it. */
  newPosts: string | null;
  onShowNew: () => void;
  /** Older posts exist: the "loading more" row shows under the list, and `moreRef` gets it to watch. */
  more: boolean;
  moreRef?: Ref<HTMLDivElement>;
  /** The first page is on its way. */
  loading?: boolean;
  /** Said in place of the list when it has no posts ("No posts yet", "Posts did not load"). */
  empty?: string | null;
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
  const sort = posts.length > 0 && props.onSort ? (
    <SegTabs aria-label="Sort posts" className={kitSlots.postSort} items={SORTS} onValueChange={props.onSort}
      size="sm" value={props.sort ?? "latest"} />
  ) : null;
  const more = props.more && posts.length ? <SkeletonRows count={2} label="Loading more posts" ref={moreRef} /> : null;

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
  return <DesktopPanel {...props} head={head} list={list} moreRows={more} />;
}

/**
 * The desktop panel: the feed, and the rail beside it. With nothing to put in the rail the feed takes
 * its 300px track and the 24px gap, rather than sitting beside 324px of nothing; the rail returns the
 * moment either section has something to say.
 */
function DesktopPanel({ calls, talk, onOpenCall, head, list, moreRows }:
  PostsPanelProps & Readonly<{ head: ReactNode; list: ReactNode; moreRows: ReactNode }>) {
  // The rail keeps its track whether or not it has anything in it. Giving the space back when it
  // is empty re-measures every post the moment a later page adds a call or a second post about
  // one coin, and that read lands mid-scroll.
  return (
    <div aria-label="Posts" className={styles.panel} role="tabpanel">
      <div className="hp-cq">
        <div className="hp-wrap">
          <div className={clsx("hp-feed", fadeCard.surface)}>
            {head}
            {list}
            {moreRows}
          </div>
          <PostsRail calls={calls ?? []} onOpenCall={onOpenCall ?? (() => undefined)} talk={talk ?? []} />
        </div>
      </div>
    </div>
  );
}

function PostList({ frame, grid, posts, handlers, loading, empty, onRetry }: PostsPanelProps & Readonly<{ grid: boolean }>) {
  if (loading) return <SkeletonRows count={4} label="Loading posts" />;
  if (posts.length) {
    const Post = frame === "desktop" ? DesktopPost : PhonePost;
    return (
      <div className={clsx("hp-grid", grid && styles.grid)}>
        {posts.map((post) => <Post handlers={handlers} key={post.id} post={post} />)}
      </div>
    );
  }
  return empty ? (
    <div className={styles.empty}>
      <p className="k-row-sub">{empty}</p>
      {onRetry ? <KitButton onClick={onRetry} size="sm">Retry</KitButton> : null}
    </div>
  ) : null;
}
