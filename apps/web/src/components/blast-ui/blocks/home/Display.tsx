"use client";

import { KitButton } from "../../kit/KitButton.tsx";

import { createContext, use, type ReactNode } from "react";
import { EyeIcon } from "../../Icons.tsx";
import { IconButton } from "../../kit/IconButton.tsx";
import { KitPopover, KitPopoverPanel, KitPopoverTrigger } from "../../kit/KitPopover.tsx";
import { Seg } from "../../kit/Seg.tsx";
import styles from "./Display.module.css";

type Display = {
  focus: boolean;
  top: boolean;
  setFocus: (focus: boolean) => void;
  setTop: (open: boolean) => void;
  rankings: ReactNode;
};
export const HomeDisplay = createContext<Display | null>(null);

export function TopToggle() {
  const display = use(HomeDisplay);
  return display && <KitButton variant="text" className={styles.toggle} type="button" aria-expanded={display.top} onClick={() => display.setTop(!display.top)}>
    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M1 12l5-5 3 3 6-7m-5 0h5v5" /></svg>
    Top 10
    <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2"><path d="M1 4l5 5 5-5" /></svg>
  </KitButton>;
}

export function TopCoins() {
  const display = use(HomeDisplay);
  return display?.top ? display.rankings : null;
}

export function DisplayMenu({ children }: { children?: ReactNode }) {
  const display = use(HomeDisplay);
  if (!display) return children;
  return <KitPopover>
    <KitPopoverTrigger render={<IconButton aria-label="Display" title="Display" tone="muted" className={styles.eye}><EyeIcon /></IconButton>} />
    <KitPopoverPanel title="Display">
      <div className={styles.panel}>
      <Seg aria-label="Row density" value={display.focus ? "focus" : "standard"} onValueChange={(value) => display.setFocus(value === "focus")}
        items={[{ value: "focus", label: "Focus" }, { value: "standard", label: "Standard" }]} />
      <p>{display.focus ? "Compact rows with key figures" : "Charts and trade counts when available"}</p>
      {children && <div className={styles.order}>Tab order {children}</div>}
      </div>
    </KitPopoverPanel>
  </KitPopover>;
}
