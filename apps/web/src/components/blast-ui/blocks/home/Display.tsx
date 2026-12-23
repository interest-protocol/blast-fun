"use client";

import { Collapse } from "../../Collapse.tsx";
import { prefersReducedMotion } from "../../use-shell-prefs.ts";
import { DisclosureButton } from "../../kit/DisclosureButton.tsx";

import { HomeDisplay, type DisplaySettings } from "../../controls.ts";
import { use, type ReactNode } from "react";
import { KitDialog, KitDialogHeader, KitDialogPopup } from "../../kit/KitDialog.tsx";
import { KitSheet, KitSheetHeader, KitSheetPopup } from "../../kit/KitSheet.tsx";
import { Seg } from "../../kit/Seg.tsx";
import styles from "./Display.module.css";

function RankingIcon() {
  return <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M1 12l5-5 3 3 6-7m-5 0h5v5" /></svg>;
}

export function TopToggle() {
  const display = use(HomeDisplay);
  return display && <DisclosureButton variant="ghost" className={styles.toggle} aria-expanded={display.top} leadingIcon={<RankingIcon />} onClick={() => {
    // The trigger sticks to the viewport while the ranking strip lives at the top of the board.
    if (!display.top && window.scrollY > 0) window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? "instant" : "smooth" });
    display.setTop(!display.top);
  }}>Top 10</DisclosureButton>;
}

/** `still`: Buy mode is on, and only the lists below trade, so the strip steps back instead of opening a coin. */
export function TopCoins({ still = false, children }: Readonly<{ still?: boolean; children: ReactNode }>) {
  const display = use(HomeDisplay);
  return display && <Collapse className={styles.topPanel} open={display.top} keepMounted={false}><div className={styles.top} inert={still}>{children}</div></Collapse>;
}

export function DisplayMenu({ children, phone = false, settings }: Readonly<{
  children?: ReactNode; phone?: boolean; settings?: DisplaySettings;
}>) {
  const display = settings ?? use(HomeDisplay);
  if (!display) return children;
  const panel = (
    <div className={styles.panel}>
      <Seg aria-label="Row density" value={display.focus ? "focus" : "standard"} onValueChange={(value) => display.setFocus(value === "focus")}
        items={[{ value: "focus", label: "Focus" }, { value: "standard", label: "Standard" }]} />
      <p>{display.focus ? "Compact rows with key figures" : "Charts and trade counts when available"}</p>
      {children && <div className={styles.order}>{children}</div>}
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
