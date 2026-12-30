"use client";

import clsx from "clsx";
import { useCallback, useId, useState, type ReactNode } from "react";

import { Sheet, SheetClose, SheetHeading } from "#web/components/blast-ui/Sheet.tsx";
import { usePhoneLayout } from "#web/components/blast-ui/use-shell-prefs.ts";

import { useChartAbove } from "./chart-above.ts";
import styles from "./trade-sheet.module.css";

/**
 * A coin's trade rail in a sheet (the coin page's Trade, Home's Buy). On a phone the page's chart stays in view above
 * it, and pulling it down closes it, so its room goes to the trade: the title and the close button are there for a
 * screen reader and a keyboard, and the button shows while it has the focus.
 */
export function TradeSheet({ open, title, onClose, onClosed, children }: Readonly<{
  open: boolean;
  title: string;
  onClose: () => void;
  onClosed?: () => void;
  children: ReactNode;
}>) {
  const titleId = useId();
  const phone = usePhoneLayout();
  const [sheet, setSheet] = useState<HTMLElement | null>(null);
  const findSheet = useCallback((head: HTMLElement | null) => setSheet(head?.closest<HTMLElement>('[role="dialog"]') ?? null), []);
  const overChart = useChartAbove(sheet, open && phone);
  return (
    <Sheet open={open} onRequestClose={onClose} onClosed={onClosed} labelledBy={titleId} className={clsx(styles.sheet, overChart && styles.overChart)} hasDock>
      <div className={styles.head} ref={findSheet}>
        <SheetHeading id={titleId} title={title} />
        <SheetClose onClick={onClose} />
      </div>
      {children}
    </Sheet>
  );
}
