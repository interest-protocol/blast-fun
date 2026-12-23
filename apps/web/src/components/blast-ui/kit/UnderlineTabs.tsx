"use client";

import { Tabs } from "@base-ui/react/tabs";
import clsx from "clsx";
import { useCallback, useLayoutEffect, useRef, type RefObject } from "react";

import { EASE_OUT, T2 } from "../motion-tokens.ts";
import { prefersReducedMotion } from "../../ui-libraries/browser-prefs.ts";
import styles from "./UnderlineTabs.module.css";

type Frame = Readonly<{ tab: string; left: number; width: number; colors?: string[] }>;
export type TabMotion = RefObject<Frame | null | undefined>;

// The owner survives a tab change, even when the phone replaces its entire panel.
// Its layout cleanup runs before the outgoing underline detaches on page exit.
export function useTabMotion(): TabMotion {
  const frame = useRef<Frame | null | undefined>(null);
  useLayoutEffect(() => {
    frame.current = null;
    return () => { frame.current = undefined; };
  }, []);
  return frame;
}

type Props<T extends string> = Readonly<{
  label: string;
  tabs: readonly T[];
  tab: T;
  names: Readonly<Record<T, string>>;
  keys?: Readonly<Record<T, string>>;
  unread?: Readonly<Partial<Record<T, boolean>>>;
  onTab: (tab: T) => void;
  className?: string;
  motion?: TabMotion;
  instant?: boolean;
  /** Link to panels kept mounted by the page, including live data providers. */
  panelGroup?: string;
  /** Phone labels chosen by CSS before hydration. Accessible names stay the same. */
  shortNames?: Readonly<Partial<Record<T, string>>>;
  /** What each tab is, in plain words under its name, for names a newcomer may not know. */
  hints?: Readonly<Record<T, string>>;
  /** The tab stays as it is for now, and the others say so. */
  locked?: boolean;
}>;

// The selected word sizes the line, including on the server and while fonts load.
// Only a change of selection needs geometry. Ref cleanup sees the outgoing line
// mid-flight, before React removes it, even when the phone replaces its screen.
/** Text tabs with a sliding underline, keyboard navigation and optional unread dots. */
export function UnderlineTabs<T extends string>({ label, tabs, tab, names, keys, unread, onTab, className, motion, instant, panelGroup, shortNames, hints, locked = false }: Props<T>) {
  const local = useTabMotion();
  const underline = useCallback((line: HTMLSpanElement | null) => {
    if (!line || instant) return;
    const list = line.closest('[role="tablist"]')!;
    const buttons = motion ? Array.from(list.querySelectorAll<HTMLElement>('[role="tab"]')) : [];
    const previous = motion ?? local;
    const from = previous.current;
    if (from && from.tab !== tab && from.width && !prefersReducedMotion()) {
      const { left, width } = line.getBoundingClientRect();
      if (width) {
        const transform = `translateX(${from.left - left}px) scaleX(${from.width / width})`;
        line.animate([{ transform }, { transform: "none" }], { duration: T2, easing: EASE_OUT });
      }
      // Desktop keeps its buttons and their CSS transitions. A new phone screen
      // picks up the outgoing colors for the same transition.
      from.colors?.forEach((color, index) => {
        buttons[index]?.animate([{ color }, {}], { duration: 140, easing: EASE_OUT });
      });
    }
    return () => {
      if (previous.current === undefined) return;
      if (prefersReducedMotion()) {
        previous.current = null;
        return;
      }
      const { left, width } = line.getBoundingClientRect();
      const colors = motion ? buttons.map((button) => getComputedStyle(button).color) : undefined;
      previous.current = { tab, left, width, colors };
    };
  }, [instant, local, motion, tab]);

  return (
    <Tabs.Root className={styles.root} onValueChange={(next) => onTab(next as T)} value={tab}>
      <Tabs.List activateOnFocus aria-label={label} className={clsx(styles.list, className)}>
        {tabs.map((id) => {
          const dot = id !== tab && unread?.[id];
          return (
            <Tabs.Tab id={panelGroup ? `${panelGroup}-${id}` : undefined}
              aria-controls={panelGroup ? `${panelGroup}-${id}-panel` : undefined}
              aria-keyshortcuts={keys?.[id]} aria-label={names[id] + (hints ? `: ${hints[id]}` : "") + (dot ? ", new" : "")}
              className={styles.tab} disabled={locked && id !== tab} key={id} value={id}>
              <span className={clsx(styles.label, hints && styles.hinted)} data-short-name={shortNames?.[id]}>
                {shortNames?.[id] ? <span className={styles.fullName}>{names[id]}</span> : names[id]}
                {hints && <span className={styles.hint}>{hints[id]}</span>}
                {dot && <span aria-hidden="true" className={styles.dot} />}
                {id === tab && <span aria-hidden="true" className={styles.line} ref={underline} />}
              </span>
            </Tabs.Tab>
          );
        })}
      </Tabs.List>
    </Tabs.Root>
  );
}
