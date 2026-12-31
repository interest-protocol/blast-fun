"use client";

import { PanelRightIcon, TrendIcon } from "../../Icons.tsx";
import { Collapse } from "../../Collapse.tsx";
import { prefersReducedMotion } from "../../use-shell-prefs.ts";
import { DisclosureButton } from "../../kit/DisclosureButton.tsx";
import { IconButton } from "../../kit/IconButton.tsx";

import { HomeDisplay, type DisplaySettings } from "../../controls.ts";
import { use, type ReactNode } from "react";
import { KitWindow, KitWindowPopup } from "../../kit/KitWindow.tsx";
import { Seg } from "../../kit/Seg.tsx";
import { useBackToProfileMenu, useDisplayFromMenu } from "../../shell-actions.tsx";
import styles from "./Display.module.css";

export function TopToggle() {
  const display = use(HomeDisplay);
  return display && <DisclosureButton variant="ghost" className={styles.toggle} aria-expanded={display.top} leadingIcon={<TrendIcon size={16} strokeWidth={2.2} />} onClick={() => {
    // The trigger sticks to the viewport while the ranking strip lives at the top of the board.
    if (!display.top && window.scrollY > 0) window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? "instant" : "smooth" });
    display.setTop(!display.top);
  }}>Top 10</DisclosureButton>;
}

export function TopCoins({ children }: Readonly<{ children: ReactNode }>) {
  const display = use(HomeDisplay);
  return display && <Collapse className={styles.topPanel} open={display.top} keepMounted={false}><div>{children}</div></Collapse>;
}

/** Shows or hides the panels at Home's right side. It is on the page only while there is room for them. */
export function SideToggle() {
  const display = use(HomeDisplay);
  if (!display) return null;
  const { side, setSide } = display;
  return <IconButton aria-expanded={side} aria-label="Side panels" className={styles.sideToggle} onClick={() => setSide(!side)} square tone="matte">
    <PanelRightIcon paneClassName={side ? styles.pane : undefined} />
  </IconButton>;
}

export function DisplayMenu({ children, settings }: Readonly<{ children?: ReactNode; settings?: DisplaySettings }>) {
  const display = settings ?? use(HomeDisplay);
  const [fromMenu, setFromMenu] = useDisplayFromMenu();
  const change = (open: boolean) => {
    if (!open) setFromMenu(false);
    display?.setOpen(open);
  };
  const back = useBackToProfileMenu(() => change(false));
  if (!display) return children;
  return (
    <KitWindow open={display.open} onOpenChange={change}>
      <KitWindowPopup onBack={fromMenu ? back : undefined} title="Display">
        <div className={styles.panel}>
          <Seg aria-label="Row density" value={display.focus ? "focus" : "standard"} onValueChange={(value) => display.setFocus(value === "focus")}
            items={[{ value: "focus", label: "Focus" }, { value: "standard", label: "Standard" }]} />
          <p>{display.focus ? "Compact rows with key figures" : "Charts and trade counts when available"}</p>
          {children && <div className={styles.order}>{children}</div>}
        </div>
      </KitWindowPopup>
    </KitWindow>
  );
}
