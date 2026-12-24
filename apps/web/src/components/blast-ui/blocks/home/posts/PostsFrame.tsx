"use client";

import clsx from "clsx";
import type { ReactNode, Ref } from "react";

import fadeCard from "../../../FadeCard.module.css";
import { SkeletonBox, SkeletonText } from "../../../Skeleton.tsx";
import { ThesisPost } from "../../coin/ThesisPost.tsx";
import thesis from "../../coin/ThesisPost.module.css";
import type { RailCoin } from "./post.ts";
import type { PostFrame } from "./PostParts.tsx";
import styles from "./PostsPanel.module.css";
import { PostsRail } from "./PostsRail.tsx";

/**
 * Where the Theses tab puts its parts. Desktop: the feed fills the width beside the rail, as the board's `hp-cq` grid;
 * the rail keeps its place from the first frame, so new highlights never reflow the feed mid-scroll. Phone: the list's
 * hidden heading, then the docked new-theses pill over the list and what follows it.
 */
export function PostsFrame({ frame, grid, bare, standalone, pill, more, traded, children }: Readonly<{
  frame: PostFrame;
  grid: boolean;
  /** Words in place of theses: no card around them. */
  bare?: boolean;
  /** Nothing for the rail either: the words take the middle. */
  standalone?: boolean;
  pill?: ReactNode;
  more?: ReactNode;
  traded?: readonly RailCoin[];
  children: ReactNode;
}>) {
  if (frame === "phone") {
    return (
      <>
        <h2 className="vh">Theses</h2>
        <div className={clsx("hp-list", styles.phoneList, thesis.flat)}>
          <div aria-label="Theses" role="tabpanel">
            <div aria-live="polite" className="np-dock">{pill}</div>
            {children}
          </div>
          {more}
        </div>
      </>
    );
  }
  return (
    <div aria-label="Theses" className={styles.panel} role="tabpanel">
      <div className="hp-cq">
        <div className={clsx("hp-wrap", standalone && styles.standalone)}>
          {/* The list's rows share one matte surface, as Home's lanes do; the grid's cards keep their own. */}
          <div className="hp-feed">
            <div aria-live="polite" className={clsx("np-dock", styles.deskDock)}>{pill}</div>
            {grid || bare ? children : <div className={clsx("hp-list", styles.feedList, thesis.flat, fadeCard.surface)}>{children}</div>}
            {more}
          </div>
          {standalone ? null : <PostsRail traded={traded ?? []} />}
        </div>
      </div>
    </div>
  );
}

/** Theses on their way, as rows or cards of the size they come in. */
export function PostPlaceholders({ grid, count, label, more, ref }: Readonly<{
  grid: boolean;
  count: number;
  label: string;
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

/** The tab before its first theses, and before its own code: nothing moves when either comes. */
export function PostsLoading({ frame, view }: Readonly<{ frame: PostFrame; view?: "list" | "grid" }>) {
  const grid = frame === "desktop" && view === "grid";
  return <PostsFrame frame={frame} grid={grid}><PostPlaceholders count={4} grid={grid} label="Loading theses" /></PostsFrame>;
}
