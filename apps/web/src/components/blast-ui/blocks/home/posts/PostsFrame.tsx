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
 * hidden heading, then the docked new-trades pill over the list and what follows it. People's theses come first, and
 * the trades under them get a heading of their own.
 */
export function PostsFrame({ frame, grid, bare, standalone, theses, pill, more, traded, children }: Readonly<{
  frame: PostFrame;
  grid: boolean;
  /** Words in place of trades: no card around them. */
  bare?: boolean;
  /** Nothing for the rail either: the words take the middle. */
  standalone?: boolean;
  /** People's theses, over the trades. */
  theses?: ReactNode;
  pill?: ReactNode;
  more?: ReactNode;
  traded?: readonly RailCoin[];
  /** The trades; left out while the theses over them are on their way. */
  children?: ReactNode;
}>) {
  const heading = theses && children ? <LatestTrades level={3} /> : null;
  if (frame === "phone") {
    return (
      <>
        <h2 className="vh">Theses</h2>
        <div className={clsx("hp-list", styles.phoneList, thesis.flat)}>
          <div aria-label="Theses" role="tabpanel">
            {theses}
            {heading}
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
            {theses}
            {heading}
            <div aria-live="polite" className={clsx("np-dock", styles.deskDock)}>{pill}</div>
            {children && !bare ? <PostSurface frame={frame} grid={grid}>{children}</PostSurface> : children}
            {more}
          </div>
          {standalone ? null : <PostsRail traded={traded ?? []} />}
        </div>
      </div>
    </div>
  );
}

/** What tells trades apart from the theses over them. */
export function LatestTrades({ level }: Readonly<{ level: 2 | 3 }>) {
  const Heading = `h${level}` as const;
  return <Heading className={styles.part}>Latest trades</Heading>;
}

/** What a list of posts stands on: a desktop list its matte card; a grid's cards and a phone's rows have their own. */
export function PostSurface({ frame, grid, children }: Readonly<{ frame: PostFrame; grid: boolean; children: ReactNode }>) {
  if (grid || frame === "phone") return children;
  return <div className={clsx("hp-list", styles.feedList, thesis.flat, fadeCard.surface)}>{children}</div>;
}

/** Posts on a surface: flat rows, or a grid of cards of one height. */
export function PostRows({ grid, children }: Readonly<{ grid: boolean; children: ReactNode }>) {
  return <div className={clsx("hp-grid", grid && [styles.grid, thesis.tiles])}>{children}</div>;
}

/** Theses on their way, as rows or cards of the size they come in. */
export function PostPlaceholders({ grid, count, label, ref }: Readonly<{
  grid: boolean;
  count: number;
  label: string;
  ref?: Ref<HTMLDivElement>;
}>) {
  return (
    <div aria-busy="true" aria-label={label} ref={ref} role="status">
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

/** Theses on their way, on the surface they come on. */
export function ThesesLoading({ frame, grid }: Readonly<{ frame: PostFrame; grid: boolean }>) {
  return <PostSurface frame={frame} grid={grid}><PostPlaceholders count={4} grid={grid} label="Loading theses" /></PostSurface>;
}

/** The tab before its own code, as it stands before its first theses: nothing moves when either comes. `order` is the phone's switch. */
export function PostsLoading({ frame, view, order }: Readonly<{ frame: PostFrame; view?: "list" | "grid"; order?: ReactNode }>) {
  const grid = frame === "desktop" && view === "grid";
  return <PostsFrame frame={frame} grid={grid} theses={<>{order}<ThesesLoading frame={frame} grid={grid} /></>} />;
}
