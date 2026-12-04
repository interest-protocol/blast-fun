/*
 * The one way Home shows a figure nobody can know yet.
 *
 * Home's rule is that a data cell is never blank: a reader cannot tell an empty cell from a
 * broken page, and a column of aligned numbers with holes in it looks wrong even when it is
 * right. So an unknown figure is a dash, and the dash always says why it is there.
 */

/** The glyph for a figure that is not known, as the board draws it (an em dash, not an en dash). */
export const NO_FIGURE = "—";

export type NoFigureProps = Readonly<{
  /** Why this is not known, in a reader's words: "No trades in the last 24 hours". */
  note: string;
  /** What to draw instead of the dash, for a reason that has a word: "New". */
  text?: string;
  className?: string;
}>;

/**
 * A figure that is not known: the dash (or its word), muted, with the reason as its tooltip and
 * the same reason spoken, so a screen reader is told as much as a pointer is.
 */
export function NoFigure({ note, text, className }: NoFigureProps) {
  return (
    <span className={className} title={note}>
      <span aria-hidden="true">{text ?? NO_FIGURE}</span>
      <span className="vh">{note}</span>
    </span>
  );
}
