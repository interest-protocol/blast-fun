import clsx from "clsx";
import type { ReactNode } from "react";

import { SegTabs } from "#web/components/blast-ui/kit/Seg.tsx";

import styles from "./profile-board.module.css";

/** The profile's three tabs (Jose, 2026-11-28). Positions leads: it is what the page is for. */
export const PROFILE_TABS = [
  { value: "positions", label: "Positions" },
  { value: "history", label: "History" },
  { value: "posts", label: "Posts" },
] as const;

export type ProfileTab = (typeof PROFILE_TABS)[number]["value"];

export function isProfileTab(value: string): value is ProfileTab {
  return PROFILE_TABS.some((tab) => tab.value === value);
}

/**
 * The tab card: the board's tab row, the export beside it, and the chosen tab's panel.
 *
 * Presentational — the selection and the export are the screen's, so a fixture can render any tab at
 * any width. Every panel reserves the same floor (`.panel`), so switching tabs never resizes the card
 * and a tab with nothing in it is a quiet band rather than a collapse.
 */
export function ProfileBoard({
  tab,
  onTabChange,
  tools,
  children,
}: Readonly<{
  tab: ProfileTab;
  onTabChange?: (tab: ProfileTab) => void;
  /** The export control, drawn beside the tabs; absent on someone else's profile. */
  tools?: ReactNode;
  children: ReactNode;
}>) {
  return (
    <section aria-label="Profile sections" className={clsx("card", styles.card)}>
      <div className={styles.tabs}>
        <SegTabs
          aria-label="Profile sections"
          items={PROFILE_TABS.map((item) => ({ value: item.value, label: item.label }))}
          onValueChange={onTabChange}
          value={tab}
        />
        {tools ? <div className={styles.tools}>{tools}</div> : null}
      </div>
      <div className={styles.body}>{children}</div>
    </section>
  );
}
