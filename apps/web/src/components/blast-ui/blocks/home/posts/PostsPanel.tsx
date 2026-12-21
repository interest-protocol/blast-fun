"use client";

import { BoardAction } from "#web/components/blast-ui/kit/BoardAction.tsx";
import clsx from "clsx";
import fadeCard from "../../../FadeCard.module.css";
import type { ReactNode, Ref } from "react";

import { EmptyState } from "../../../EmptyState.tsx";
import { HomeEmpty } from "../BlastGirlDance.tsx";
import { KitButton } from "../../../kit/KitButton.tsx";
import { SkeletonBox, SkeletonText } from "../../../Skeleton.tsx";
import { ThesisPost } from "../../coin/ThesisPost.tsx";
import { DesktopPost } from "./DesktopPost.tsx";
import { PhonePost } from "./PhonePost.tsx";
import type { PostHandlers, PostView, RailCoin } from "./post.ts";
import { UpArrowIcon } from "./post-icons.tsx";
import { PostsRail } from "./PostsRail.tsx";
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
  const { frame, newPosts, onShowNew } = props;
  const grid = frame === "desktop" && props.view === "grid";
  const pill = newPosts ? (
    <BoardAction surface="newPosts" onClick={onShowNew}>
      <UpArrowIcon form={frame} />
      {newPosts}
    </BoardAction>
  ) : null;
  const list = <PostList {...props} grid={grid} />;
  const more = props.more ? (
    props.onLoadOlder ? <KitButton block onClick={props.onLoadOlder} variant="text">Load older theses</KitButton>
      : <PostPlaceholders grid={grid} count={2} label="Loading more theses" ref={moreRef} />
  ) : null;

  if (frame === "phone") {
    return (
      <>
        <h2 className="vh">Theses</h2>
        <div className={clsx("hp-list", styles.phoneList, thesis.flat, fadeCard.surface)}>
          <div aria-label="Theses" role="tabpanel">
            <div aria-live="polite" className="np-dock">{pill}</div>
            {list}
          </div>
          {more}
        </div>
      </>
    );
  }
  const dock = <div aria-live="polite" className={clsx("np-dock", styles.deskDock)}>{pill}</div>;
  return <DesktopPanel {...props} dock={dock} grid={grid} list={list} moreRows={more} />;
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

function PostList({ frame, grid, posts, handlers, loading, empty, onRetry }: PostsPanelProps & Readonly<{ grid: boolean }>) {
  if (posts.length) {
    return (
      <div className={clsx("hp-grid", grid && styles.grid)}>
        {postCards(frame, posts, handlers)}
        {onRetry ? <KitButton onClick={onRetry} size="sm">Retry theses</KitButton> : null}
      </div>
    );
  }
  if (loading) return <PostPlaceholders grid={grid} count={4} label="Loading theses" />;
  if (!empty) return null;
  if (onRetry) return <EmptyState action={<KitButton onClick={onRetry} size="lg">Retry</KitButton>} role="alert" title={empty} />;
  return <HomeEmpty title={empty} />;
}

function PostPlaceholders({ grid, count, label, ref }: Readonly<{
  grid: boolean; count: number; label: string; ref?: Ref<HTMLDivElement>;
}>) {
  return (
    <div aria-busy="true" aria-label={label} ref={ref} role="status">
      <div aria-hidden="true" className={clsx("hp-grid", grid && styles.grid)}>
        {Array.from({ length: count }, (_, index) => (
          <ThesisPost key={index}
            avatar={<SkeletonBox className={styles.avatar} round />}
            author={<SkeletonText>Trader name</SkeletonText>}
            time={<SkeletonText>5m</SkeletonText>}
            action={{ text: <SkeletonText>Bought a position</SkeletonText> }}
            extra={<SkeletonText>Words about this coin and its market</SkeletonText>}
            well={<SkeletonBox className={styles.well} />}
            lead={<SkeletonText>Trade activity</SkeletonText>}
            buy={<SkeletonBox className={styles.buy} />}
          />
        ))}
      </div>
    </div>
  );
}

function postCards(frame: PostsPanelProps["frame"], posts: readonly PostView[], handlers: PostHandlers) {
  const Post = frame === "desktop" ? DesktopPost : PhonePost;
  return posts.map((post) => <Post handlers={handlers} key={post.id} post={post} />);
}
