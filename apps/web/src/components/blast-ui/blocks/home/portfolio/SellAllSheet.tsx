"use client";

import type { ReactNode } from "react";

import { KitSheet, KitSheetPopup } from "../../../kit/KitSheet.tsx";
import styles from "./SellAll.module.css";

/** The phone's Sell all, over the wallet sheet it opens from: every way out leads back there. */
export function SellAllSheet({ open, onBack, children }: Readonly<{ open: boolean; onBack: () => void; children: ReactNode }>) {
  return (
    <KitSheet onOpenChange={(next) => { if (!next) onBack(); }} open={open}>
      <KitSheetPopup aria-label="Sell all" className={styles.sheet} id="sell-all-sheet">{children}</KitSheetPopup>
    </KitSheet>
  );
}
