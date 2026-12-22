"use client";

import clsx from "clsx";
import type { ReactNode } from "react";
import list from "#web/components/blast-ui/blocks/profile/HistoryRow.module.css";
import styles from "#web/components/blast-ui/blocks/profile/Profile.module.css";
import { UnderlineTabs } from "#web/components/blast-ui/kit/UnderlineTabs.tsx";

const sections = ["positions", "trades", "launches", "calls"] as const;
/** Orders are yours alone. */
const ownerSections = [...sections, "orders"] as const;
export type Section = (typeof ownerSections)[number];
const names = { positions: "Positions", trades: "Trades", launches: "Launches", calls: "Calls", orders: "Orders" };

/** What someone holds, traded, launched and called: the same tabs on a profile and on a wallet. */
export function ActivityTabs({ section, select, orders = false, children }: Readonly<{
  section: Section; select: (next: Section) => void; orders?: boolean; children: ReactNode;
}>) {
  const tabs: readonly Section[] = orders ? ownerSections : sections;
  return <>
    <UnderlineTabs className={clsx(list.tabs, styles.sections)} label="Profile sections" tabs={tabs} tab={section} names={names} onTab={select} panelGroup="wallet" />
    {/* Each tab names a panel that exists; only the open one has content. */}
    {tabs.map(id => <section className={styles.panel} hidden={id !== section} id={`wallet-${id}-panel`} key={id} role="tabpanel" aria-labelledby={`wallet-${id}`} tabIndex={0}>
      {id === section ? children : null}
    </section>)}
  </>;
}
