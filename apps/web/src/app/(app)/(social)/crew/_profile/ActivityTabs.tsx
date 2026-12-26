"use client";

import type { ReactNode } from "react";
import { PageTabs } from "#web/components/blast-ui/PageTabs.tsx";

const sections = ["positions", "trades", "theses", "launches", "calls"] as const;
/** Orders are yours alone. */
export const ownerSections = [...sections, "orders"] as const;
/** A wallet alone writes nothing and calls nothing. */
const walletSections = ["positions", "trades", "launches"] as const;
export type Section = (typeof ownerSections)[number];
/** What anyone may read from an account that keeps its money to itself. */
export const publicSections: readonly Section[] = ["theses", "calls"];
const names = { positions: "Positions", trades: "Trades", theses: "Theses", launches: "Launches", calls: "Calls", orders: "Orders" };

/** What someone holds, traded, wrote, launched and called: a wallet has the ones the chain can fill. */
export function ActivityTabs({ section, select, tabs = sections, wallet = false, children }: Readonly<{
  section: Section; select: (next: Section) => void; tabs?: readonly Section[]; wallet?: boolean; children: ReactNode;
}>) {
  return <PageTabs group="wallet" label={wallet ? "Wallet sections" : "Profile sections"} names={names} onTab={select} tab={section} tabs={wallet ? walletSections : tabs}>{children}</PageTabs>;
}
