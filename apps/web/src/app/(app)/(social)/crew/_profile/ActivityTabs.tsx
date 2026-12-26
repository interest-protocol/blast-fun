"use client";

import type { ReactNode } from "react";
import { PageTabs } from "#web/components/blast-ui/PageTabs.tsx";

const sections = ["positions", "trades", "theses", "launches", "calls"] as const;
/** Orders are yours alone. */
const ownerSections = [...sections, "orders"] as const;
/** A wallet alone writes nothing and calls nothing. */
const walletSections = ["positions", "trades", "launches"] as const;
export type Section = (typeof ownerSections)[number];
const names = { positions: "Positions", trades: "Trades", theses: "Theses", launches: "Launches", calls: "Calls", orders: "Orders" };

/** What someone holds, traded, wrote, launched and called: a wallet has the ones the chain can fill. */
export function ActivityTabs({ section, select, orders = false, wallet = false, children }: Readonly<{
  section: Section; select: (next: Section) => void; orders?: boolean; wallet?: boolean; children: ReactNode;
}>) {
  const tabs: readonly Section[] = wallet ? walletSections : orders ? ownerSections : sections;
  return <PageTabs group="wallet" label={wallet ? "Wallet sections" : "Profile sections"} names={names} onTab={select} tab={section} tabs={tabs}>{children}</PageTabs>;
}
