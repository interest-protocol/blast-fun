"use client";

import dynamic from "next/dynamic";
import { Suspense } from "react";

import { PostsFrame, ThesesLoading } from "#web/components/blast-ui/blocks/home/posts/PostsFrame.tsx";

import { StartThesis } from "../../theses/StartThesis.tsx";
import styles from "./HomePosts.module.css";
import type { HomePostsProps } from "./PostsFeed.tsx";
import { ThesesOnly, ThesisOrderSwitch } from "./ThesisOrderSwitch.tsx";

// A saved Theses tab still renders on the server. Other tabs skip the feed's code until Theses is opened.
const PostsFeed = dynamic(() => import("./PostsFeed.tsx").then((module) => module.PostsFeed));

/**
 * Home's Theses tab. It renders the tab's whole panel (its own `role="tabpanel"`; on the phone also the list's hidden
 * heading) inside the kit's resets, so a screen drops it in where the tab's content goes. While its code loads, the tab
 * already stands as it does while its theses load.
 */
export function HomePosts(props: HomePostsProps) {
  const { frame, home } = props;
  const grid = frame === "desktop" && props.view === "grid";
  // The desktop has both in the tabs row.
  const bar = frame === "phone" ? <div className={styles.bar}><ThesisOrderSwitch home={home} touch /><ThesesOnly home={home} /></div> : null;
  const write = <StartThesis frame={frame} grid={grid} />;
  return (
    <div className={styles.kit} data-kit="">
      <Suspense fallback={<PostsFrame bar={bar} frame={frame} grid={grid} write={write}><ThesesLoading grid={grid} /></PostsFrame>}>
        <PostsFeed {...props} bar={bar} write={write} />
      </Suspense>
    </div>
  );
}
