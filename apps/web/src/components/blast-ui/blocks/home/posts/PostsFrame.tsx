"use client";

import clsx from "clsx";
import type { ReactNode } from "react";

import fadeCard from "../../../FadeCard.module.css";
import { ArrowUpIcon } from "../../../Icons.tsx";
import { BoardAction } from "../../../kit/BoardAction.tsx";
import { SkeletonBox, SkeletonText } from "../../../Skeleton.tsx";
import { ThesisPost } from "../../coin/ThesisPost.tsx";
import thesis from "../../coin/ThesisPost.module.css";
import { onceTouched, whileRead } from "../while-read.ts";
import type { PostFrame } from "./PostParts.tsx";
import styles from "./PostsFrame.module.css";

/**
 * Where the Theses tab puts its parts: the line a thesis is written from, then one feed of theses and trades, and the
 * pill for the trades that landed since. On a phone the order switch stands over them; on a desktop it is in the tabs row.
 */
export function PostsFrame({ frame, grid, bar, write, waiting = 0, onShowNew, onHold, children }: Readonly<{
  frame: PostFrame;
  grid: boolean;
  /** The phone's order switch. */
  bar?: ReactNode;
  write?: ReactNode;
  /** Trades that landed while the reader was on the feed. */
  waiting?: number;
  onShowNew?: () => void;
  /** The feed stays as it is while the reader is on it. */
  onHold?: (held: boolean) => void;
  children: ReactNode;
}>) {
  const phone = frame === "phone";
  const pill = <div aria-live="polite" className={phone ? "np-dock" : styles.deskDock}>
    {waiting > 0 && <BoardAction onClick={onShowNew} surface="newPosts"><ArrowUpIcon strokeWidth={2.2} />{waiting} new {waiting === 1 ? "trade" : "trades"}</BoardAction>}
  </div>;
  return <>
    {phone && <h2 className="vh">Theses</h2>}
    <div aria-label="Theses" className={clsx(styles.panel, phone && ["hp-list", styles.phoneList, thesis.flat])} role="tabpanel" {...(onHold && (phone ? onceTouched : whileRead)(onHold))}>
      {bar}
      {pill}
      <PostSurface frame={frame} grid={grid}>
        {phone ? <div className={styles.bleed}>{write}</div> : write}
        {children}
      </PostSurface>
    </div>
  </>;
}

/** What tells an author's trades apart from their theses over them. */
export function LatestTrades() {
  return <h2 className={styles.part}>Latest trades</h2>;
}

/** What a list of posts stands on: a desktop list its matte card; a grid's cards and a phone's rows have their own. */
function PostSurface({ frame, grid, children }: Readonly<{ frame: PostFrame; grid: boolean; children: ReactNode }>) {
  if (grid || frame === "phone") return children;
  return <div className={clsx("hp-list", styles.feedList, thesis.flat, fadeCard.surface)}>{children}</div>;
}

/** Posts on a surface: flat rows, or a grid of cards of one height. */
export function PostRows({ grid, children }: Readonly<{ grid: boolean; children: ReactNode }>) {
  return <div className={clsx("hp-grid", grid && [styles.grid, thesis.tiles])}>{children}</div>;
}

/** The feed on its way, as rows or cards of the size a thesis comes in. */
export function ThesesLoading({ grid }: Readonly<{ grid: boolean }>) {
  return (
    <div aria-busy="true" aria-label="Loading theses" role="status">
      <div aria-hidden="true" className={clsx("hp-grid", grid && [styles.grid, thesis.tiles])}>
        {Array.from({ length: 4 }, (_, index) => (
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
