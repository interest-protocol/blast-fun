"use client";

import clsx from "clsx";
import type { ReactNode } from "react";

import { KitPopover, KitPopoverNote, KitPopoverTrigger } from "../../kit/KitPopover.tsx";
import styles from "./PositionStamp.module.css";

/** The size a thesis was written from. A null figure keeps its column empty, so the other stays in place. */
export type StampFigures =
  | Readonly<{ share: string | null; value: string | null; muted?: boolean }>
  /** Words in place of the figures ("No position", "Position private"), always quiet. */
  | Readonly<{ words: string }>;

/** What became of the position since: green kept or grown, red reduced, quiet when it can't be compared. */
export type StampLive = Readonly<{ text: string; tone?: "up" | "down" }>;

/** A position's size: its share of supply, then its value, each in a column of one width so sizes compare down a list. */
export function PositionFigures({ figures, inline = false }: Readonly<{
  figures: StampFigures;
  /** Inside a line of text: the two figures sit together instead of in columns. */
  inline?: boolean;
}>) {
  if ("words" in figures) return <span className={clsx(styles.figures, styles.words)} data-inline={inline || undefined}>{figures.words}</span>;
  return (
    <span className={clsx(styles.figures, "mono num")} data-inline={inline || undefined} data-muted={figures.muted || undefined}>
      <span>{figures.share}</span>
      {inline && figures.share && figures.value ? <span aria-hidden="true">·</span> : null}
      <span>{figures.value}</span>
    </span>
  );
}

/**
 * The frozen position a thesis was posted from, on the thesis's right edge: the size, then what
 * became of it. Both lines always hold their height, so rows line up without a price or a live
 * line. A press shows `facts`: the amount, the price and when it was read. `label` says which
 * position it is when it isn't the frozen one (a holder's, now). With no facts it is plain text.
 */
export function PositionStamp({ label = "Position when posted", figures, live, facts }: Readonly<{
  label?: string;
  figures: StampFigures;
  live: StampLive | null;
  facts: readonly Readonly<{ label: string; value: ReactNode }>[];
}>) {
  // A dust position stays quiet whole: its live line is no louder than its size.
  const tone = "muted" in figures && figures.muted ? undefined : live?.tone;
  const lines = (
    <>
      <span className="sr-only">{label}: </span>
      <PositionFigures figures={figures} />
      <span className={styles.live} data-k={tone}>{live?.text}</span>
    </>
  );
  if (facts.length === 0) return <span className={styles.stamp}>{lines}</span>;
  return (
    <KitPopover>
      <KitPopoverTrigger className={styles.stamp}>{lines}</KitPopoverTrigger>
      <KitPopoverNote side="bottom" label={label}>
        <dl className={styles.facts}>
          {facts.map(({ label: fact, value }) => <div key={fact}><dt>{fact}</dt><dd className="num">{value}</dd></div>)}
        </dl>
      </KitPopoverNote>
    </KitPopover>
  );
}
