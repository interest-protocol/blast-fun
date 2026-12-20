"use client";

import { Collapse } from "../../Collapse.tsx";
import { prefersReducedMotion } from "../../use-shell-prefs.ts";
import { ChevronDownIcon } from "../../kit/icons.tsx";
import { KitButton } from "../../kit/KitButton.tsx";

import { HomeDisplay, type DisplaySettings } from "../../controls.ts";
import { use, type ReactNode } from "react";
import { KitDialog, KitDialogHeader, KitDialogPopup } from "../../kit/KitDialog.tsx";
import { KitSheet, KitSheetHeader, KitSheetPopup } from "../../kit/KitSheet.tsx";
import { Seg } from "../../kit/Seg.tsx";
import styles from "./Display.module.css";

export function TopToggle() {
  const display = use(HomeDisplay);
  return display && <KitButton variant="text" className={styles.toggle} type="button" aria-expanded={display.top} onClick={() => {
    // The trigger sticks to the viewport while the ranking strip lives at the top of the board.
    if (!display.top && window.scrollY > 0) window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? "instant" : "smooth" });
    display.setTop(!display.top);
  }}>
    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M1 12l5-5 3 3 6-7m-5 0h5v5" /></svg>
    {display.tape ? "Trades" : "Top 10"}
    <ChevronDownIcon />
  </KitButton>;
}

export function TopCoins({ children }: Readonly<{ children: ReactNode }>) {
  const display = use(HomeDisplay);
  return display && <Collapse open={display.top} keepMounted={false}>{children}</Collapse>;
}

export function TopChoice() {
  const display = use(HomeDisplay);
  return display && <Seg fit aria-label="Show above launches" value={display.tape ? "tape" : "top"}
    items={[{ value: "top", label: "Top 10" }, { value: "tape", label: "Trade tape" }]}
    onValueChange={(value) => display.setTape(value === "tape")} />;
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
