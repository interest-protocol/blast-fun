"use client";

import type { ReactNode } from "react";
import { PageTabs } from "#web/components/blast-ui/PageTabs.tsx";
import { sections, walletSections, type Section } from "./profile-sections.ts";

const names = { positions: "Positions", trades: "Trades", theses: "Theses", launches: "Launches", calls: "Calls", orders: "Orders" };

/** What someone holds, traded, wrote, launched and called: a wallet has the ones the chain can fill. */
export function ActivityTabs({ section, select, tabs = sections, wallet = false, children }: Readonly<{
  section: Section | null; select: (next: Section) => void; tabs?: readonly Section[]; wallet?: boolean; children: ReactNode;
}>) {
  return <PageTabs group="wallet" label={wallet ? "Wallet sections" : "Profile sections"} names={names} onTab={select} tab={section} tabs={wallet ? walletSections : tabs}>{children}</PageTabs>;
}
