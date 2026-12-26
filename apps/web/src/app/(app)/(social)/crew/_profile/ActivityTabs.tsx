"use client";

import type { ReactNode } from "react";
import { PageTabs } from "#web/components/blast-ui/PageTabs.tsx";

const sections = ["positions", "trades", "theses", "launches", "calls"] as const;
/** Orders are yours alone. */
export const ownerSections = [...sections, "orders"] as const;
export type Section = (typeof ownerSections)[number];
/** What anyone may read from an account that keeps its money to itself. */
export const publicSections: readonly Section[] = ["theses", "calls"];
const names = { positions: "Positions", trades: "Trades", theses: "Theses", launches: "Launches", calls: "Calls", orders: "Orders" };

/** What someone holds, traded, wrote, launched and called: the same tabs on a profile and on a wallet. */
export function ActivityTabs({ section, select, tabs = sections, children }: Readonly<{
  section: Section; select: (next: Section) => void; tabs?: readonly Section[]; children: ReactNode;
}>) {
  return <PageTabs group="wallet" label="Profile sections" names={names} onTab={select} tab={section} tabs={tabs}>{children}</PageTabs>;
}
