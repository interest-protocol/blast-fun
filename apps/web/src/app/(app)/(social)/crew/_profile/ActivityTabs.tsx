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
  return <>
    <UnderlineTabs className={clsx(list.tabs, styles.sections)} label="Profile sections" tabs={orders ? ownerSections : sections} tab={section} names={names} onTab={select} panelGroup="wallet" />
    <section className={styles.panel} id={`wallet-${section}-panel`} role="tabpanel" aria-labelledby={`wallet-${section}`} tabIndex={0}>
      {children}
    </section>
  </>;
}
