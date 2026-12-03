"use client";

import { Button } from "@base-ui/react/button";
import type { Ref } from "react";

import { KitButton } from "../../../kit/KitButton.tsx";
import { SegTabs } from "../../../kit/Seg.tsx";
import { Spinner, SpinnerRow } from "../../../kit/Spinner.tsx";
import { DesktopPost } from "./DesktopPost.tsx";
import { PhonePost } from "./PhonePost.tsx";
import type { PostHandlers, PostView, RailCall, RailTalk } from "./post.ts";
import { UpArrowIcon } from "./post-icons.tsx";
import { PostsRail } from "./PostsRail.tsx";
import styles from "./PostsPanel.module.css";

/** The desktop sort: newest first, or the most rockets first. */
export type PostsSort = "latest" | "top";

const SORTS = [
  { value: "latest", label: "Latest" },
  { value: "top", label: "Top" },
] as const;

export type PostsPanelProps = Readonly<{
  frame: "desktop" | "phone";
  posts: readonly PostView[];
  handlers: PostHandlers;
  /** Desktop: the sort control's choice. */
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
export function PostsPanel(props: PostsPanelProps) {
  const { frame, posts, handlers, newPosts, onShowNew } = props;
  const Post = frame === "desktop" ? DesktopPost : PhonePost;
  const pill = newPosts ? (
    <Button className="np" onClick={onShowNew}>
      <UpArrowIcon form={frame} />
      {newPosts}
    </Button>
  ) : null;
  const list = props.loading ? <SpinnerRow label="Loading posts" /> : posts.length ? (
    <div className="hp-grid">
      {posts.map((post) => <Post handlers={handlers} key={post.id} post={post} />)}
    </div>
  ) : props.empty ? (
    <div className={styles.empty}>
      <p className="k-row-sub">{props.empty}</p>
      {props.onRetry ? <KitButton onClick={props.onRetry} size="sm">Retry</KitButton> : null}
    </div>
  ) : null;
  const more = props.more && posts.length ? <MoreRow moreRef={props.moreRef} /> : null;

  if (frame === "phone") {
    return (
      <>
        <h2 className="vh">Posts</h2>
        <div className={`hp-list ${styles.phoneList}`}>
          <div aria-label="Posts" role="tabpanel">
            <div aria-live="polite" className="np-dock">{pill}</div>
            {list}
          </div>
          {more}
        </div>
      </>
    );
  }
  return (
    <div aria-label="Posts" className={styles.panel} role="tabpanel">
      <div className="hp-cq">
        <div className="hp-wrap">
          <div className="hp-feed">
            <div className="hp-head">
              <SegTabs aria-label="Sort posts" className="hp-seg" items={SORTS} size="sm" value={props.sort ?? "latest"}
                onValueChange={(next) => props.onSort?.(next)} />
              <div aria-live="polite" className="np-slot">{pill}</div>
            </div>
            {list}
            {more}
          </div>
          <PostsRail calls={props.calls ?? []} onOpenCall={props.onOpenCall ?? (() => undefined)} talk={props.talk ?? []} />
        </div>
      </div>
    </div>
  );
}

/**
 * The board's "loading more" row, drawn here with the kit's classes because `SpinnerRow` takes no
 * ref and the list watches this row to read the next page.
 */
function MoreRow({ moreRef }: Readonly<{ moreRef?: Ref<HTMLDivElement> }>) {
  return (
    <div className="k-spinrow" ref={moreRef} role="status">
      <Spinner />
      <span className="vh">Loading more posts</span>
    </div>
  );
}
