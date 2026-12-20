"use client";

import type { ReactNode } from "react";
import { DisplayMenu, TopToggle } from "../Display.tsx";

import { kitSlots } from "#web/components/blast-ui/kit/board-slots.ts";
import clsx from "clsx";
import { KitSheetTrigger, type KitSheetHandle } from "../../../kit/KitSheet.tsx";
import { UnderlineTabs, type TabMotion } from "../../../kit/UnderlineTabs.tsx";

import { IconButton } from "../../../kit/IconButton.tsx";
import { FiltersIcon, SortIcon } from "../../../kit/icons.tsx";
import { GridIcon, ListIcon } from "../../../kit/icons.tsx";
import { Seg } from "../../../kit/Seg.tsx";
import styles from "./PhoneTabs.module.css";

/** Home's three lists, in the phone's tab row. The coins your traders bought are Trending's Following chip. */
export type PhoneHomeTab = "launches" | "trending" | "posts";

export const PHONE_TAB_NAME: Readonly<Record<PhoneHomeTab, string>> = {
  launches: "Launches",
  trending: "Trending",
  posts: "Theses",
};

/** The filter button at the end of the row. */
export type PhoneTabsFilter = Readonly<{
  handle?: KitSheetHandle;
  /** Its name, e.g. "New filters, set" or "Filters: sorted by Market cap". */
  "aria-label": string;
  /** Any filter on: the pink dot. */
  on: boolean;
  /** Whether the sheet it opens is open. */
  open: boolean;
  /** `tabs` on Posts, where the button opens the tab order instead of filters. */
  kind?: "filters" | "tabs";
}>;

export type PhoneTabsProps = Readonly<{
  /** The tabs in the user's order. */
  personal?: ReactNode;
  tabs: readonly PhoneHomeTab[];
  tab: PhoneHomeTab;
  motion?: TabMotion;
  onTab: (tab: PhoneHomeTab) => void;
  /** Tabs with something new since last seen: a dot, read out as ", new". */
  unread?: Readonly<Partial<Record<PhoneHomeTab, boolean>>>;
  /** List or grid; null hides the toggle (only Launches has a grid), keeping its space. */
  view: "list" | "grid" | null;
  onView?: (view: "list" | "grid") => void;
  /** The filter button; null leaves its space empty (a list with nothing to filter). */
  filter: PhoneTabsFilter | null;
  onFilter: () => void;
  /** The row is pinned under the header. */
  stuck?: boolean;
}>;

/**
 * Home's tab row on the phone: the three lists with an underline that slides to the chosen one,
 * the list/grid toggle and the filter button. Sticks under the header while the page scrolls.
 */
export function PhoneTabs({ personal, tabs, tab, motion, onTab, unread, view, onView, filter, onFilter, stuck = false }: PhoneTabsProps) {
  return (
    <div className={view === "list" ? `mn-st ${styles.heading}` : "mn-st"} data-stuck={stuck ? "true" : "false"}>
      <div className={clsx("mn-row", styles.bar)}>
        <UnderlineTabs label="Home lists" motion={motion} names={PHONE_TAB_NAME} onTab={onTab} tab={tab} tabs={tabs} unread={unread} />
        {view ? (
          <Seg aria-label="View" className={styles.view} fit value={view} onValueChange={(next) => onView?.(next)}
            items={[
              { value: "list", label: null, "aria-label": "Show as list", icon: <ListIcon /> },
              { value: "grid", label: null, "aria-label": "Show as grid", icon: <GridIcon /> },
            ]} />
        ) : (
          <span aria-hidden="true" className="mn-sp" />
        )}
      </div>
      <div className={styles.secondary}>
        {personal && <TopToggle />}
        {personal}
        {filter?.handle ? (
          <KitSheetTrigger handle={filter.handle} render={<IconButton aria-label={filter["aria-label"]} className={kitSlots.filterButton} dot={filter.on} size="sm"><FiltersIcon /></IconButton>} />
        ) : filter ? (
          <IconButton
            aria-expanded={filter.open}
            aria-haspopup="dialog"
            aria-label={filter["aria-label"]}
            className={kitSlots.filterButton}
            dot={filter.on}
            onClick={onFilter}
            size="sm"
          >
            {filter.kind === "tabs" ? <SortIcon /> : <FiltersIcon />}
          </IconButton>
        ) : (
          <span aria-hidden="true" className="mn-sp" />
        )}
        <DisplayMenu />
      </div>
    </div>
  );
}
