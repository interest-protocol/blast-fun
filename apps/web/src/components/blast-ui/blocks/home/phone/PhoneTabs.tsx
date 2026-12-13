"use client";

import { kitSlots } from "#web/components/blast-ui/kit/board-slots.ts";
import clsx from "clsx";
import { KitSheetTrigger, type KitSheetHandle } from "../../../kit/KitSheet.tsx";
import { Tabs } from "@base-ui/react/tabs";
import { useLayoutEffect, useRef } from "react";

import { IconButton } from "../../../kit/IconButton.tsx";
import { FiltersIcon, SortIcon } from "../../../kit/icons.tsx";
import { ViewGlyphs } from "./phone-icons.tsx";
import { RankingPause } from "../RankingPause.tsx";
import styles from "./PhoneTabs.module.css";

/** Home's three lists, in the phone's tab row. The coins your traders bought are Trending's Following chip. */
export type PhoneHomeTab = "launches" | "trending" | "posts";

export const PHONE_TAB_NAME: Readonly<Record<PhoneHomeTab, string>> = {
  launches: "Launches",
  trending: "Trending",
  posts: "Posts",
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
  tabs: readonly PhoneHomeTab[];
  tab: PhoneHomeTab;
  onTab: (tab: PhoneHomeTab) => void;
  /** Tabs with something new since last seen: a pink dot, read out as ", new". */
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
 * Brings the chosen tab fully into the strip when it is not, scrolling the strip itself.
 *
 * The strip scrolls sideways where four words do not fit (a 320px screen gives it 200px for 244px
 * of words), so the tab a user just chose can sit outside it — above all when the order changes
 * under them or the page opens on a tab that is off to the right. It sets `scrollLeft` on the strip
 * rather than calling `scrollIntoView`, which walks up the ancestors and would scroll the page too.
 * The margin leaves the neighbouring word part-shown, which is what tells a reader there is more.
 */
function keepInView(strip: HTMLElement, chosen: HTMLElement): void {
  const margin = 16;
  const left = chosen.offsetLeft - margin;
  const right = chosen.offsetLeft + chosen.offsetWidth + margin;
  let target = null;
  if (left < strip.scrollLeft) target = left;
  else if (right > strip.scrollLeft + strip.clientWidth) target = right - strip.clientWidth;
  if (target === null) return;
  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  strip.scrollTo({ behavior: still ? "auto" : "smooth", left: Math.max(0, target) });
}

/**
 * Home's tab row on the phone: the three lists with an underline that slides to the chosen one,
 * the list/grid toggle and the filter button. Sticks under the header while the page scrolls.
 */
export function PhoneTabs({ tabs, tab, onTab, unread, view, onView, filter, onFilter, stuck = false }: PhoneTabsProps) {
  const list = useRef<HTMLDivElement>(null);
  // The underline sits under the chosen word: its offset and width are measured, as only the
  // browser knows the label widths, and set as custom properties (no inline style in the server render).
  useLayoutEffect(() => {
    const el = list.current;
    if (!el) return;
    const place = () => {
      const chosen = el.querySelector<HTMLElement>('[aria-selected="true"]');
      if (!chosen) return;
      el.style.setProperty("--x", String(chosen.offsetLeft));
      el.style.setProperty("--w", String(chosen.offsetWidth));
      keepInView(el, chosen);
    };
    place();
    const watch = new ResizeObserver(place);
    watch.observe(el);
    return () => watch.disconnect();
  }, [tab, tabs]);

  return (
    <div className={view === "list" ? `mn-st ${styles.heading}` : "mn-st"} data-stuck={stuck ? "true" : "false"}>
      <Tabs.Root className={clsx("mn-row", styles.bar)} onValueChange={(next) => onTab(next as PhoneHomeTab)} value={tab}>
        <Tabs.List aria-label="Home lists" className={clsx("mn-tabs", styles.tabs)} ref={list}>
          {tabs.map((id) => {
            const dot = id !== tab && !!unread?.[id];
            return (
              <Tabs.Tab aria-label={PHONE_TAB_NAME[id] + (dot ? ", new" : "")} key={id} value={id}>
                <span>{PHONE_TAB_NAME[id]}</span>
                {dot ? <span aria-hidden="true" className="tdot" /> : null}
              </Tabs.Tab>
            );
          })}
          <span aria-hidden="true" className="mn-ul" />
        </Tabs.List>
        {tab !== "posts" && <RankingPause />}
        {view ? (
          <IconButton
            aria-label={view === "grid" ? "Show as list" : "Show as grid"}
            onClick={() => onView?.(view === "grid" ? "list" : "grid")}
            size="sm"
          >
            <ViewGlyphs view={view} />
          </IconButton>
        ) : (
          <span aria-hidden="true" className="mn-sp" />
        )}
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
      </Tabs.Root>
    </div>
  );
}
