"use client";

import { keyShortcuts } from "./hotkeys.ts";

import { DisplayMenu, SideToggle, TopToggle } from "../Display.tsx";

import { kitSlots } from "#web/components/blast-ui/kit/board-slots.ts";
import clsx from "clsx";
import type { ReactNode } from "react";

import { GridIcon, ListIcon } from "../../../Icons.tsx";
import { UnderlineTabs } from "../../../kit/UnderlineTabs.tsx";
import { Seg } from "../../../kit/Seg.tsx";
import controls from "../../../kit/Toolbar.module.css";
import { OrderList } from "./OrderList.tsx";
import styles from "./DesktopTabs.module.css";

import { DESKTOP_TAB_NAME, type DesktopHomeTab } from "./desktop-tabs.ts";

export type { DesktopHomeTab } from "./desktop-tabs.ts";

export type DesktopView = "list" | "grid";

export type DesktopTabsProps = Readonly<{
  /** The tabs in the user's order and their keyboard shortcuts. */
  tabs: readonly DesktopHomeTab[];
  keys: Readonly<Record<DesktopHomeTab, string>>;
  tab: DesktopHomeTab;
  onTab: (tab: DesktopHomeTab) => void;
  /** Tabs with something new since last seen: a dot, read out as ", new". */
  unread?: Readonly<Partial<Record<DesktopHomeTab, boolean>>>;
  /** The search field (`DesktopSearch`), between the tabs and the buttons. */
  search?: ReactNode;
  /** Personal launch filters, between the tabs and search. */
  launchFilters?: ReactNode;
  /** The panels at the right side can stand beside this tab, so their switch shows. */
  sides?: boolean;
  /** The open tab's own action, next to the tabs. */
  beside?: ReactNode;
  /** List or grid; null hides the switch. */
  view: DesktopView | null;
  onView?: (view: DesktopView) => void;
  /** The switch's keyboard shortcut ("G"). */
  viewKey?: string;
  /**
   * Filters and sort (`DesktopFilterPopover`, `DesktopSortPopover`), beside the view switch. A tab with
   * none (Launches filters in its lanes; Posts) keeps the button's room, so the switch beside it does
   * not slide when the tab changes.
   */
  filters?: ReactNode;
  /** Display reorders tabs by pointer or keyboard. */
  order: DesktopTabOrderProps;
}>;

export type DesktopTabOrderProps = Readonly<{
  onMove: (tab: DesktopHomeTab, to: number) => void;
  /** Back to the starting order. */
  onReset: () => void;
  changed: boolean;
}>;

/**
 * Home's list row on desktop: the three lists, the search field, then the list or
 * grid switch, the filters and the Display dialog with tab order.
 */
function observeTabHeight(node: HTMLDivElement | null) {
  const home = node?.closest<HTMLElement>("[data-desktop-home]");
  if (!node || !home) return;
  // The exact height: offsetHeight rounds, which can leave a hairline between the toolbar and a row pinned under it.
  const measure = () => home.style.setProperty("--home-tabs-height", node.getBoundingClientRect().height + "px");
  measure();
  if (typeof ResizeObserver === "undefined") return;
  const observer = new ResizeObserver(measure);
  observer.observe(node);
  return () => observer.disconnect();
}

export function DesktopTabs({ tabs, keys, tab, onTab, unread, search, launchFilters, sides = false, beside, view, onView, viewKey, filters, order }: DesktopTabsProps) {
  return (
    <div className={clsx("hm-lhd", styles.toolbar)} ref={observeTabHeight} data-personal={launchFilters ? true : undefined}>
      <UnderlineTabs label="Home lists" className={clsx(kitSlots.homeTabs, styles.tabs)} keys={keys} names={DESKTOP_TAB_NAME}
        onTab={onTab} tab={tab} tabs={tabs} unread={unread} />
      {launchFilters && <TopToggle />}
      {launchFilters}
      {beside && <div className={styles.beside}>{beside}</div>}
      {search}
      <div className={clsx("hm-lhd-r", styles.actions)}>
        <DisplayMenu><TabOrder tabs={tabs} {...order} /></DisplayMenu>
        {view ? (
          <Seg aria-keyshortcuts={viewKey && keyShortcuts(viewKey)} aria-label="View" className={clsx(kitSlots.viewSwitch, controls.control)} fit
            onValueChange={(next) => onView?.(next)} value={view}
            items={[
              { value: "list", label: null, "aria-label": "List", icon: <ListIcon /> },
              { value: "grid", label: null, "aria-label": "Grid", icon: <GridIcon /> },
            ]} />
        ) : null}
        {filters ?? <span aria-hidden="true" className={styles.slot} />}
        {sides && <SideToggle />}
      </div>
    </div>
  );
}

export function TabOrder({ tabs, onMove, onReset, changed }: DesktopTabOrderProps & Pick<DesktopTabsProps, "tabs">) {
  return <OrderList changed={changed} label="Tabs" noun="tab" onMove={onMove} onReset={onReset} resetWord="Tabs reset" title="Tab order"
    items={tabs.map((id) => ({ id, name: DESKTOP_TAB_NAME[id] }))} />;
}
