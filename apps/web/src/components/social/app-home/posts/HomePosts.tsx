"use client";

import { PostsPanel, type PostsPanelProps } from "#web/components/blast-ui/blocks/home/posts/PostsPanel.tsx";

import styles from "./HomePosts.module.css";
import { useHomePosts, type HomePostsInput } from "./use-home-posts";

export type HomePostsProps = HomePostsInput & Readonly<Pick<PostsPanelProps, "frame" | "view">>;

/**
 * Home's Posts tab: the For You feed as the board's post cards, live. It renders the tab's whole
 * panel (its own `role="tabpanel"`; on the phone also the list's hidden heading) inside the kit's
 * resets, so a screen drops it in where the tab's content goes.
 */
export function HomePosts({ frame, view, ...input }: HomePostsProps) {
  const posts = useHomePosts(input);
  return (
    <div className={styles.kit} data-kit="">
      <PostsPanel {...posts} onBrowse={() => input.home.openTab("launches")} frame={frame} view={view} />
    </div>
  );
}
