"use client";

import dynamic from "next/dynamic";
import { Suspense } from "react";

import { PostsLoading } from "#web/components/blast-ui/blocks/home/posts/PostsFrame.tsx";

import styles from "./HomePosts.module.css";
import type { HomePostsProps } from "./PostsFeed.tsx";

// A saved Activity tab still renders on the server. Other tabs skip the feed's code until Activity is opened.
const PostsFeed = dynamic(() => import("./PostsFeed.tsx").then((module) => module.PostsFeed));

/**
 * Home's Activity tab. It renders the tab's whole panel (its own `role="tabpanel"`; on the phone also the list's hidden
 * heading) inside the kit's resets, so a screen drops it in where the tab's content goes. While its code loads, the tab
 * already stands as it does while its rows load.
 */
export function HomePosts(props: HomePostsProps) {
  return (
    <div className={styles.kit} data-kit="">
      <Suspense fallback={<PostsLoading frame={props.frame} view={props.view} />}><PostsFeed {...props} /></Suspense>
    </div>
  );
}
