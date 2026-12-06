"use client";

import clsx from "clsx";
import { useId, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";

import { Chip } from "../../../kit/Chip.tsx";
import { IconButton } from "../../../kit/IconButton.tsx";
import { GridIcon, ListIcon, SortIcon } from "../../../kit/icons.tsx";
import { KitButton } from "../../../kit/KitButton.tsx";
import { KitPopover, KitPopoverPopup, KitPopoverTitle, KitPopoverTrigger } from "../../../kit/KitPopover.tsx";
import { Seg, SegTabs } from "../../../kit/Seg.tsx";
import styles from "./DesktopTabs.module.css";
import keyStyles from "./key-capture.module.css";
import { useLandFocus } from "./land-focus.ts";

/** Home's four lists. */
export type DesktopHomeTab = "launches" | "trending" | "following" | "posts";

export const DESKTOP_TAB_NAME: Readonly<Record<DesktopHomeTab, string>> = {
  launches: "Launches",
  trending: "Trending",
  following: "Following",
  posts: "Posts",
};

/** The board's first order and keys; Reset in the Tabs popover goes back to them. */
export const DESKTOP_TAB_ORDER: readonly DesktopHomeTab[] = ["launches", "trending", "following", "posts"];
export const DESKTOP_TAB_KEYS: Readonly<Record<DesktopHomeTab, string>> = { launches: "Q", trending: "W", following: "E", posts: "R" };

export type DesktopView = "list" | "grid";

export type DesktopTabsProps = Readonly<{
  /** The tabs in the user's order, and each one's key. */
  tabs: readonly DesktopHomeTab[];
  keys: Readonly<Record<DesktopHomeTab, string>>;
  tab: DesktopHomeTab;
  onTab: (tab: DesktopHomeTab) => void;
  /** Tabs with something new since last seen: a pink dot, read out as ", new". */
  unread?: Readonly<Partial<Record<DesktopHomeTab, boolean>>>;
  /** The search field (`DesktopSearch`), between the tabs and the buttons. */
  search?: ReactNode;
  /** List or grid; null hides the switch (Following, Posts). */
  view: DesktopView | null;
  onView?: (view: DesktopView) => void;
  /** The switch's key ("G"), shown under it on hover or focus. */
  viewKey?: string;
  /** Filters and sort (`DesktopFilterPopover`, `DesktopSortPopover`), before the Tabs button; none on Posts. */
  filters?: ReactNode;
  /** The Tabs popover: move a tab (drag, or Alt and an arrow key) and change its key. */
  order: DesktopTabOrderProps;
}>;

export type DesktopTabOrderProps = Readonly<{
  onMove: (tab: DesktopHomeTab, to: number) => void;
  /**
   * A new key for a tab, upper-cased. Return why it cannot be (shown under the key, and the key
   * stays in edit) or null once applied; the screen swaps keys that clash with another tab.
   */
  onKeyChange: (tab: DesktopHomeTab, key: string) => string | null;
  /** Back to the first order and keys; off while nothing changed. */
  onReset: () => void;
  changed: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}>;

/**
 * Home's list row on desktop: the four lists with their keys, the search field, then the list or
 * grid switch, the filters and the Tabs button that reorders the lists and changes their keys.
 */
function observeTabHeight(node: HTMLDivElement | null) {
  const home = node?.closest<HTMLElement>("[data-desktop-home]");
  if (!node || !home) return;
  const measure = () => home.style.setProperty("--home-tabs-height", node.offsetHeight + "px");
  measure();
  if (typeof ResizeObserver === "undefined") return;
  const observer = new ResizeObserver(measure);
  observer.observe(node);
  return () => observer.disconnect();
}

export function DesktopTabs({ tabs, keys, tab, onTab, unread, search, view, onView, viewKey, filters, order }: DesktopTabsProps) {
  return (
    <div className="hm-lhd" ref={observeTabHeight}>
      <SegTabs aria-label="Home lists" className={`hm-tabs ${styles.tabs}`} onValueChange={onTab} value={tab}
        items={tabs.map((id) => ({ value: id, label: DESKTOP_TAB_NAME[id], hotkey: keys[id], dot: id !== tab && !!unread?.[id] }))} />
      {search}
      <div className="hm-lhd-r">
        {view ? (
          <Seg aria-keyshortcuts={viewKey} aria-label="View" className="hm-view" fit hotkey={viewKey ? { key: viewKey, placement: "below" } : undefined}
            onValueChange={(next) => onView?.(next)} size="sm" value={view}
            items={[
              { value: "list", label: <span>List</span>, icon: <ListIcon /> },
              { value: "grid", label: <span>Grid</span>, icon: <GridIcon /> },
            ]} />
        ) : null}
        {filters}
        <TabOrder keys={keys} tabs={tabs} {...order} />
      </div>
    </div>
  );
}

function TabOrder({ tabs, keys, onMove, onKeyChange, onReset, changed, open, onOpenChange }: DesktopTabOrderProps & Pick<DesktopTabsProps, "tabs" | "keys">) {
  const [editing, setEditing] = useState<DesktopHomeTab | null>(null);
  const [error, setError] = useState<Readonly<{ tab: DesktopHomeTab; text: string }> | null>(null);
  const [message, setMessage] = useState("");
  const [lifted, setLifted] = useState<DesktopHomeTab | null>(null);
  const list = useRef<HTMLOListElement>(null);
  const uid = useId();
  const [own, setOwn] = useState(false);
  const shown = open ?? own;
  useLandFocus(shown, list, ".tb-h");

  const move = (id: DesktopHomeTab, to: number) => {
    if (to < 0 || to >= tabs.length || tabs.indexOf(id) === to) return;
    onMove(id, to);
    setMessage(`${DESKTOP_TAB_NAME[id]} moved to position ${to + 1}`);
  };
  const focusHandle = (id: DesktopHomeTab) =>
    requestAnimationFrame(() => list.current?.querySelector<HTMLElement>(`[data-tb="${id}"] .tb-h`)?.focus());

  const grab = (id: DesktopHomeTab) => (event: PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    setLifted(id);
  };
  const drag = (id: DesktopHomeTab) => (event: PointerEvent<HTMLButtonElement>) => {
    if (lifted !== id || !list.current) return;
    const rows = [...list.current.querySelectorAll<HTMLElement>(".tb-r")];
    const over = rows.findIndex((row) => {
      const box = row.getBoundingClientRect();
      return event.clientY >= box.top && event.clientY < box.bottom;
    });
    if (over >= 0) move(id, over);
  };
  const drop = () => setLifted(null);

  const keyDown = (id: DesktopHomeTab, index: number) => (event: KeyboardEvent<HTMLButtonElement>) => {
    if (!event.altKey || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
    event.preventDefault();
    move(id, index + (event.key === "ArrowUp" ? -1 : 1));
    focusHandle(id);
  };

  const capture = (id: DesktopHomeTab) => (event: KeyboardEvent<HTMLButtonElement>) => {
    if (editing !== id || event.key === "Tab") return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "Escape") {
      setEditing(null);
      setError(null);
      setMessage("Shortcut unchanged");
      return;
    }
    if (event.key.length !== 1 || event.metaKey || event.ctrlKey || event.altKey) return;
    const key = event.key.toUpperCase();
    const why = onKeyChange(id, key);
    if (why) {
      setError({ tab: id, text: why });
      setMessage(why);
      return;
    }
    setEditing(null);
    setError(null);
    setMessage(`${DESKTOP_TAB_NAME[id]} is now ${key}`);
  };

  return (
    <div className={styles.anchor}>
      <KitPopover onOpenChange={(next) => {
        if (!next) {
          setEditing(null);
          setError(null);
        }
        setOwn(next);
        onOpenChange?.(next);
      }} open={shown}>
        <KitPopoverTrigger render={
          <IconButton aria-label="Tabs" title="Tabs" tone="raised"><SortIcon /></IconButton>
        } />
        <KitPopoverPopup className="tb-pop">
          <div className="tb-hd">
            <KitPopoverTitle>Tabs</KitPopoverTitle>
            <KitButton aria-disabled={!changed} size="sm" variant="text"
              onClick={() => {
                onReset();
                setEditing(null);
                setError(null);
                setMessage("Tabs reset");
              }}>Reset</KitButton>
          </div>
          <ol aria-label="Tabs" className={clsx("tb-list", lifted && "drag")} ref={list}>
            {tabs.map((id, index) => {
              const name = DESKTOP_TAB_NAME[id];
              const edit = editing === id;
              return (
                <li className={clsx("tb-r", lifted === id && "tb-lift")} data-tb={id} key={id}>
                  <IconButton aria-describedby={`${uid}-how`} aria-label={`Move ${name}, position ${index + 1} of ${tabs.length}`} className={`tb-h ${styles.handle}`}
                    onKeyDown={keyDown(id, index)} onPointerCancel={drop} onPointerDown={grab(id)} onPointerMove={drag(id)} onPointerUp={drop}>
                    <svg aria-hidden="true" fill="currentColor" viewBox="0 0 24 24">
                      <circle cx="9" cy="6" r="1.6" /><circle cx="15" cy="6" r="1.6" /><circle cx="9" cy="12" r="1.6" />
                      <circle cx="15" cy="12" r="1.6" /><circle cx="9" cy="18" r="1.6" /><circle cx="15" cy="18" r="1.6" />
                    </svg>
                  </IconButton>
                  <span className="tb-n">{name}</span>
                  <span className="tb-k">
                    <Chip aria-describedby={`${uid}-${id}`} aria-label={edit ? `Press a key for ${name}, Escape cancels` : `${name} shortcut, ${keys[id]}. Change`}
                      className={`tb-kb ${keyStyles.key}`} pressed={edit} onKeyDown={capture(id)}
                      onClick={() => {
                        setEditing(edit ? null : id);
                        setError(null);
                        setMessage(edit ? "Shortcut unchanged" : `Press a key for ${name}`);
                      }}>{edit ? "Press a key" : keys[id]}</Chip>
                    <span className="tb-err" id={`${uid}-${id}`}>{error?.tab === id ? error.text : ""}</span>
                  </span>
                </li>
              );
            })}
          </ol>
          <span className="vh" id={`${uid}-how`}>Drag, or press Alt and an arrow key, to move this tab.</span>
          <span className="vh" role="status">{message}</span>
        </KitPopoverPopup>
      </KitPopover>
    </div>
  );
}
