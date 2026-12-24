"use client";

import type { ReactNode } from "react";
import { PageTabs } from "#web/components/blast-ui/PageTabs.tsx";

const sections = ["positions", "trades", "theses", "launches", "calls"] as const;
/** Orders are yours alone. */
const ownerSections = [...sections, "orders"] as const;
export type Section = (typeof ownerSections)[number];
const names = { positions: "Positions", trades: "Trades", theses: "Theses", launches: "Launches", calls: "Calls", orders: "Orders" };

/** What someone holds, traded, wrote, launched and called: the same tabs on a profile and on a wallet. */
export function ActivityTabs({ section, select, orders = false, children }: Readonly<{
  section: Section; select: (next: Section) => void; orders?: boolean; children: ReactNode;
}>) {
  const tabs: readonly Section[] = orders ? ownerSections : sections;
  return <PageTabs group="wallet" label="Profile sections" names={names} onTab={select} tab={section} tabs={tabs}>{children}</PageTabs>;
}
