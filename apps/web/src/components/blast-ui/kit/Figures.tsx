"use client";

import clsx from "clsx";

import { KitPopover, KitPopoverPopup, KitPopoverTrigger } from "./KitPopover.tsx";
import styles from "./Figures.module.css";

/*
 * The one way Home shows a figure nobody can know yet.
 *
 * Home never draws a dash and never leaves a money cell blank (Jose, 2026-12-08): a blank reads as
 * zero, and "nobody traded" must never look like "it did not move". A figure that is still loading
 * or unknown is a muted bar the size of a short figure, so nothing jumps when it lands. A reason
 * with a word of its own shows the word ("New"). The reason is spoken, and `explain` opens it on a
 * press, because a `title` never reaches a touch screen.
 */

/** The em dash some older surfaces still use (the profile portfolio); Home draws `FigurePlaceholder`. */
export const NO_FIGURE = "—";

/** A same-size stand-in for a figure that has not landed: decorative, the reason is spoken beside it. */
export function FigurePlaceholder({ className }: Readonly<{ className?: string }>) {
  return <span aria-hidden="true" className={clsx(styles.placeholder, className)} data-figure-placeholder="" />;
}

export type NoFigureProps = Readonly<{
  /** Why this is not known, in a reader's words: "No trades in the last 24 hours". */
  note: string;
  /** What to draw instead of the placeholder, for a reason that has a word: "New". */
  text?: string;
  className?: string;
  /** Open the reason on press when the figure sits outside another interactive control. */
  explain?: boolean;
}>;

/**
 * A figure that is not known: the placeholder (or its word), muted, with the reason spoken and,
 * with `explain`, opened on a press.
 */
export function NoFigure({ note, text, className, explain = false }: NoFigureProps) {
  if (explain) return (
    <KitPopover>
      <KitPopoverTrigger aria-label={note} className={clsx(className, styles.explain)} data-figure-explanation="" title={note}>
        <span aria-hidden="true">{text ?? <FigurePlaceholder />}</span>
      </KitPopoverTrigger>
      <KitPopoverPopup aria-label={note} className={styles.reason} placement="above-end" solid>{note}</KitPopoverPopup>
    </KitPopover>
  );
  return (
    <span className={className} title={note}>
      <span aria-hidden="true">{text ?? <FigurePlaceholder />}</span>
      <span className="vh">{note}</span>
    </span>
  );
}
