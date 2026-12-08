"use client";

import clsx from "clsx";

import { KitPopover, KitPopoverPopup, KitPopoverTrigger } from "./KitPopover.tsx";
import styles from "./Figures.module.css";

/*
 * The one way Home shows a figure it does not have.
 *
 * Home never draws a dash (Jose, 2026-12-08), and it tells two cases apart. A figure still on its
 * way (`pending`) is a muted bar the size of a short figure, so nothing jumps when it lands. A
 * figure known to be missing shows nothing: a bar that never fills would read as forever loading.
 * A reason with a word of its own shows the word ("New"). The reason is always spoken, and with
 * `explain` a shown word opens it on a press, because a `title` never reaches a touch screen. An
 * optional figure (volume, holders, trades) that does not exist leaves its cell empty; see
 * "Missing optional metrics" in the design system.
 */

/**
 * A same-size stand-in for a figure that has not landed: decorative, the reason is spoken beside it.
 * It takes its space at once but paints only after the kit's skeleton delay (`k-sk-visual`, 300 ms),
 * so a quick read never flashes a loading bar.
 */
export function FigurePlaceholder({ className }: Readonly<{ className?: string }>) {
  return <span aria-hidden="true" className={clsx("k-sk-visual", styles.placeholder, className)} data-figure-placeholder="" />;
}

export type NoFigureProps = Readonly<{
  /** Why this is not known, in a reader's words: "No trades in the last 24 hours". */
  note: string;
  /** What to draw instead, for a reason that has a word: "New". */
  text?: string;
  /** The figure is on its way: draw the placeholder. Without it a missing figure draws nothing. */
  pending?: boolean;
  className?: string;
  /** Open the reason on press when a word shows and the figure sits outside another interactive control. */
  explain?: boolean;
}>;

/**
 * A figure that is not known: its word, the placeholder while it loads, or nothing; the reason is
 * spoken and, with `explain` and a word to press, opened on a press.
 */
export function NoFigure({ note, text, pending = false, className, explain = false }: NoFigureProps) {
  const shown = text ?? (pending ? <FigurePlaceholder /> : null);
  if (explain && text) return (
    <KitPopover>
      <KitPopoverTrigger aria-label={note} className={clsx(className, styles.explain)} data-figure-explanation="" title={note}>
        <span aria-hidden="true">{text}</span>
      </KitPopoverTrigger>
      <KitPopoverPopup aria-label={note} className={styles.reason} placement="above-end">{note}</KitPopoverPopup>
    </KitPopover>
  );
  return (
    <span className={className} title={shown === null ? undefined : note}>
      {shown === null ? null : <span aria-hidden="true">{shown}</span>}
      <span className="vh">{note}</span>
    </span>
  );
}
