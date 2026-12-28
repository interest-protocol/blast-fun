"use client";

import { latePart, partFailed } from "#web/components/blast-ui/late-code.tsx";
import dynamic from "next/dynamic";
import { Suspense } from "react";

import { PostsLoading } from "#web/components/blast-ui/blocks/home/posts/PostsFrame.tsx";

import { AddThesis } from "../../theses/AddThesis.tsx";
import styles from "./HomePosts.module.css";
import type { HomePostsProps } from "./PostsFeed.tsx";
import { ThesisOrderSwitch } from "./ThesisOrderSwitch.tsx";

// A saved Theses tab still renders on the server. Other tabs skip the feed's code until Theses is opened.
const PostsFeed = dynamic(() => latePart(() => import("./PostsFeed.tsx").then((module) => module.PostsFeed), partFailed("Theses")));

/**
 * Home's Theses tab. It renders the tab's whole panel (its own `role="tabpanel"`; on the phone also the list's hidden
 * heading) inside the kit's resets, so a screen drops it in where the tab's content goes. While its code loads, the tab
 * already stands as it does while its theses load.
 */
export function HomePosts(props: HomePostsProps) {
  // The desktop has both in the tabs row.
  const order = props.frame === "phone" ? <div className={styles.bar}><ThesisOrderSwitch home={props.home} touch /><AddThesis /></div> : null;
  return (
    <div className={styles.kit} data-kit="">
      <Suspense fallback={<PostsLoading frame={props.frame} order={order} view={props.view} />}><PostsFeed {...props} order={order} /></Suspense>
    </div>
  );
}
