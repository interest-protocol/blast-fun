import clsx from "clsx";
import type { ReactNode } from "react";
import { CheckIcon, CopyIcon } from "../Icons";
import styles from "./CopySign.module.css";

export type CopySignSize = "inline" | "row" | "avatar" | "tile";

/** The copy glyph that turns into a check in place (Reduce Motion: an instant swap). */
export function CopyGlyph({ copied, icon, plain = false }: Readonly<{
  copied: boolean;
  icon?: ReactNode;
  /** The check keeps the button's own colour, for a pink button, where green is hard to see. */
  plain?: boolean;
}>) {
  return (
    <span aria-hidden="true" className={clsx(styles.icon, plain && styles.plain)}>
      <span data-visible={!copied}>{icon ?? <CopyIcon />}</span>
      <span data-visible={copied}><CheckIcon strokeWidth={2.6} /></span>
    </span>
  );
}

/**
 * The one copy sign: a small quiet glyph after a name or address, with a finger-sized press on touch.
 * `inline` is the 22 px slot of a coin row on Home; `avatar` and `tile` cover the picture beside them.
 */
export function CopySign({ copied, label, title, size = "row", className, onCopy, disabled, tabIndex }: Readonly<{
  copied: boolean;
  label: string;
  title?: string;
  size?: CopySignSize;
  className?: string;
  onCopy: () => void;
  disabled?: boolean;
  /** -1 inside a composite widget (a listbox option) whose own keyboard model owns focus. */
  tabIndex?: number;
}>) {
  return <button
    aria-label={label}
    className={clsx("lr2-cp", styles.sign, size !== "inline" && styles[size], className)}
    data-copied={copied || undefined}
    disabled={disabled}
    onClick={(event) => {
      // It never triggers the link or the row around it.
      event.preventDefault();
      event.stopPropagation();
      onCopy();
    }}
    // On iOS a listbox option picks on mouseup.
    onMouseUp={(event) => event.stopPropagation()}
    tabIndex={tabIndex}
    title={title}
    type="button"
  ><CopyGlyph copied={copied} /></button>;
}
