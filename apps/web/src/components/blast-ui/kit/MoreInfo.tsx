"use client";

import type { ReactNode } from "react";

import { KitPopover, KitPopoverNote, KitPopoverTrigger } from "./KitPopover.tsx";
import styles from "./MoreInfo.module.css";

/**
 * Words with a dotted line under them: a hover, a tap or the keyboard opens one short note. For detail a
 * reader can do without. A better name comes first; what costs money, can't be undone or blocks the reader is
 * a `Notice` in plain sight.
 */
export function MoreInfo({ note, side = "top", align = "start", children }: Readonly<{
  note: string;
  side?: "top" | "bottom";
  align?: "start" | "end";
  children: ReactNode;
}>) {
  return (
    <KitPopover>
      <KitPopoverTrigger aria-description={note} className={styles.words} openOnHover>{children}</KitPopoverTrigger>
      <KitPopoverNote align={align} side={side}>{note}</KitPopoverNote>
    </KitPopover>
  );
}
