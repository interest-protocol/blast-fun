"use client";

import { KitButton } from "../../kit/KitButton.tsx";

import { createContext, use, type ReactNode } from "react";
import { KitDialog, KitDialogHeader, KitDialogPopup } from "../../kit/KitDialog.tsx";
import { KitSheet, KitSheetHeader, KitSheetPopup } from "../../kit/KitSheet.tsx";
import { Seg } from "../../kit/Seg.tsx";
import styles from "./Display.module.css";

type Display = {
  open: boolean;
  setOpen: (open: boolean) => void;
  focus: boolean;
  top: boolean;
  setFocus: (focus: boolean) => void;
  setTop: (open: boolean) => void;
  rankings: ReactNode;
};
export const HomeDisplay = createContext<Display | null>(null);

export function TopToggle() {
  const display = use(HomeDisplay);
  return display && <KitButton variant="text" className={styles.toggle} type="button" aria-expanded={display.top} onClick={() => {
    // The trigger sticks to the viewport while the ranking strip lives at the top of the board.
    if (!display.top) window.scrollTo({ top: 0, behavior: "instant" });
    display.setTop(!display.top);
  }}>
    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M1 12l5-5 3 3 6-7m-5 0h5v5" /></svg>
    Top 10
    <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2"><path d="M1 4l5 5 5-5" /></svg>
  </KitButton>;
}

export function TopCoins() {
  const display = use(HomeDisplay);
  return display?.top ? display.rankings : null;
}

export function DisplayMenu({ children, phone = false }: { children?: ReactNode; phone?: boolean }) {
  const display = use(HomeDisplay);
  if (!display) return children;
  const panel = (
    <div className={styles.panel}>
      <Seg aria-label="Row density" value={display.focus ? "focus" : "standard"} onValueChange={(value) => display.setFocus(value === "focus")}
        items={[{ value: "focus", label: "Focus" }, { value: "standard", label: "Standard" }]} />
      <p>{display.focus ? "Compact rows with key figures" : "Charts and trade counts when available"}</p>
      {children && <div className={styles.order}>Tab order {children}</div>}
    </div>
  );
  return phone ? (
    <KitSheet open={display.open} onOpenChange={display.setOpen}>
      <KitSheetPopup><KitSheetHeader title="Display" />{panel}</KitSheetPopup>
    </KitSheet>
  ) : (
    <KitDialog open={display.open} onOpenChange={display.setOpen}>
      <KitDialogPopup solid><KitDialogHeader title="Display" />{panel}</KitDialogPopup>
    </KitDialog>
  );
}
