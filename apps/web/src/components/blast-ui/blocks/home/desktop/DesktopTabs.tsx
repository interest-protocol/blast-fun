"use client";

import { DisplayMenu, TopToggle } from "../Display.tsx";

import { kitSlots } from "#web/components/blast-ui/kit/board-slots.ts";
import clsx from "clsx";
import { Accessibility, PointerActivationConstraints, PointerSensor } from "@dnd-kit/dom";
import { DragOverlay, type DragDropEventHandlers } from "@dnd-kit/react";
import { isSortable, useSortable } from "@dnd-kit/react/sortable";
import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

import { DragDropProvider } from "#web/components/ui-libraries/DragDropProvider.tsx";

import { GripIcon } from "../../../Icons.tsx";
import { IconButton } from "../../../kit/IconButton.tsx";
import { GridIcon, ListIcon, SortIcon } from "../../../kit/icons.tsx";
import { KitButton } from "../../../kit/KitButton.tsx";
import { KitPopover, KitPopoverPopup, KitPopoverTitle, KitPopoverTrigger } from "../../../kit/KitPopover.tsx";
import { UnderlineTabs } from "../../../kit/UnderlineTabs.tsx";
import { Seg } from "../../../kit/Seg.tsx";
import controls from "../../../kit/Toolbar.module.css";
import styles from "./DesktopTabs.module.css";
import { useLandFocus } from "./land-focus.ts";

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
  /** List or grid; null hides the switch. */
  view: DesktopView | null;
  onView?: (view: DesktopView) => void;
  /** The switch's keyboard shortcut ("G"). */
  viewKey?: string;
  /**
   * Filters and sort (`DesktopFilterPopover`, `DesktopSortPopover`), before the Tabs button. A tab with
   * none (Launches filters in its lanes; Posts) keeps the button's room, so the switch beside it does
   * not slide when the tab changes.
   */
  filters?: ReactNode;
  /** The Tabs popover reorders tabs by pointer or keyboard. */
  order: DesktopTabOrderProps;
}>;

export type DesktopTabOrderProps = Readonly<{
  onMove: (tab: DesktopHomeTab, to: number) => void;
  /** Back to the starting order. */
  onReset: () => void;
  changed: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}>;

/**
 * Home's list row on desktop: the three lists, the search field, then the list or
 * grid switch, the filters and the Tabs button that reorders the lists.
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

export function DesktopTabs({ tabs, keys, tab, onTab, unread, search, launchFilters, view, onView, viewKey, filters, order }: DesktopTabsProps) {
  return (
    <div className={clsx("hm-lhd", styles.toolbar)} ref={observeTabHeight} data-personal={launchFilters ? true : undefined}>
      <UnderlineTabs label="Home lists" className={clsx(kitSlots.homeTabs, styles.tabs)} keys={keys} names={DESKTOP_TAB_NAME}
        onTab={onTab} tab={tab} tabs={tabs} unread={unread} />
      {launchFilters && <TopToggle />}
      {launchFilters}
      {search}
      <div className={clsx("hm-lhd-r", styles.actions)}>
        <DisplayMenu><TabOrder tabs={tabs} {...order} /></DisplayMenu>
        {view ? (
          <Seg aria-keyshortcuts={viewKey} aria-label="View" className={clsx(kitSlots.viewSwitch, controls.control)} fit
            onValueChange={(next) => onView?.(next)} value={view}
            items={[
              { value: "list", label: null, "aria-label": "List", icon: <ListIcon /> },
              { value: "grid", label: null, "aria-label": "Grid", icon: <GridIcon /> },
            ]} />
        ) : null}
        {filters ?? <span aria-hidden="true" className={styles.slot} />}

      </div>
    </div>
  );
}

const TAB_SENSORS = [PointerSensor.configure({
  activationConstraints: () => [new PointerActivationConstraints.Distance({ value: 4 })],
})];

function TabOrder({ tabs, onMove, onReset, changed, open, onOpenChange }: DesktopTabOrderProps & Pick<DesktopTabsProps, "tabs">) {
  const [message, setMessage] = useState("");
  const list = useRef<HTMLOListElement>(null);
  const instructions = useId();
  const [own, setOwn] = useState(false);
  const shown = open ?? own;
  useLandFocus(shown, list, ".tb-h");

  const move = (id: DesktopHomeTab, to: number) => {
    if (to < 0 || to >= tabs.length || tabs.indexOf(id) === to) return;
    onMove(id, to);
    setMessage(`${DESKTOP_TAB_NAME[id]} moved to position ${to + 1}`);
  };

  const drop: DragDropEventHandlers["onDragEnd"] = ({ canceled, operation: { source } }) => {
    if (canceled || !isSortable(source)) return;
    const id = tabs.find((tab) => tab === source.id);
    if (id) move(id, source.sortable.index);
  };

  const keyDown = (id: DesktopHomeTab, index: number, event: KeyboardEvent<HTMLButtonElement>) => {
    if (!event.altKey || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
    event.preventDefault();
    move(id, index + (event.key === "ArrowUp" ? -1 : 1));
    requestAnimationFrame(() => list.current?.querySelector<HTMLElement>(`[data-tb="${id}"] .tb-h`)?.focus());
  };

  return (
    <div className={styles.anchor}>
      <KitPopover onOpenChange={(next) => {
        setOwn(next);
        onOpenChange?.(next);
      }} open={shown}>
        <KitPopoverTrigger render={
          <IconButton aria-label="Tabs" tone="matte" title="Tabs"><SortIcon /></IconButton>
        } />
        <KitPopoverPopup className={kitSlots.tabPopup}>
          <div className="tb-hd">
            <KitPopoverTitle>Tabs</KitPopoverTitle>
            <KitButton aria-disabled={!changed} size="sm" variant="text"
              onClick={() => {
                onReset();
                setMessage("Tabs reset");
              }}>Reset</KitButton>
          </div>
          <DragDropProvider onDragEnd={drop} plugins={(defaults) => defaults.filter((plugin) => plugin !== Accessibility)} sensors={TAB_SENSORS}>
            <ol aria-label="Tabs" className="tb-list" ref={list}>
              {tabs.map((id, index) => (
                <TabOrderRow id={id} index={index} instructions={instructions} key={id}
                  onKeyDown={(event) => keyDown(id, index, event)} total={tabs.length} />
              ))}
            </ol>
            <DragOverlay className={styles.overlay}>
              {(source) => {
                const id = tabs.find((tab) => tab === source.id);
                return id ? (
                  <div aria-hidden="true" className={clsx("tb-r", styles.lifted)}>
                    <span className="tb-h"><GripIcon /></span>
                    <span className="tb-n">{DESKTOP_TAB_NAME[id]}</span>
                  </div>
                ) : null;
              }}
            </DragOverlay>
          </DragDropProvider>
          <span className="vh" id={instructions}>Drag, or press Alt and an arrow key, to move this tab.</span>
          <span className="vh" role="status">{message}</span>
        </KitPopoverPopup>
      </KitPopover>
    </div>
  );
}

function TabOrderRow({ id, index, instructions, onKeyDown, total }: Readonly<{
  id: DesktopHomeTab;
  index: number;
  instructions: string;
  onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
  total: number;
}>) {
  const { handleRef, isDragSource, ref } = useSortable({ id, index });
  const name = DESKTOP_TAB_NAME[id];
  return (
    <li className={clsx("tb-r", styles.row)} data-drag-source={isDragSource || undefined} data-tb={id} ref={ref}>
      <IconButton aria-describedby={instructions} aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
        aria-label={`Move ${name}, position ${index + 1} of ${total}`} className={clsx(kitSlots.dragHandle, styles.handle)}
        onKeyDown={onKeyDown} ref={handleRef}>
        <GripIcon />
      </IconButton>
      <span className="tb-n">{name}</span>
    </li>
  );
}
