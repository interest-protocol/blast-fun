"use client";

import type { ReactNode } from "react";
import { UnderlineTabs } from "./kit/UnderlineTabs.tsx";
import styles from "./PageTabs.module.css";

type PageTabsProps<T extends string> = Readonly<{
  /** What the tabs divide, for assistive tech: "Your presales". */
  label: string;
  tabs: readonly T[];
  names: Readonly<Record<T, string>>;
  /** Null while the page does not know yet which one opens: none is marked, and the content stands in no panel. */
  tab: T | null;
  /** Without it the other tabs hold their place and say they cannot be opened yet. */
  onTab?: (tab: T) => void;
  /** Names the panels, so two sets of tabs on a page never share an id. */
  group: string;
  /** The open tab's content. */
  children: ReactNode;
}>;

/** A page's sections: underlined tabs over one panel each. A short tab keeps the page tall enough to stay under the pointer. */
export function PageTabs<T extends string>({ label, tabs, names, tab, onTab, group, children }: PageTabsProps<T>) {
  return <div className={styles.page}>
    <UnderlineTabs className={styles.tabs} label={label} names={names} locked={!onTab} onTab={next => onTab?.(next)} panelGroup={group} tab={tab} tabs={tabs} />
    {/* Each tab names a panel that exists; only the open one has content. */}
    {tabs.map(id => <section aria-labelledby={`${group}-${id}`} className={styles.panel} hidden={id !== tab} id={`${group}-${id}-panel`} key={id} role="tabpanel" tabIndex={0}>
      {id === tab ? children : null}
    </section>)}
    {tab === null ? <div className={styles.panel}>{children}</div> : null}
  </div>;
}
