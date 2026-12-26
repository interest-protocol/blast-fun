"use client";

import { lazy, Suspense, useSyncExternalStore } from "react";
import { shortAddress } from "@blast/core/web/format.ts";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { OrdersFrame } from "#web/components/launchpad/trade/orders/OrdersFrame.tsx";
import { ActivityTabs } from "./ActivityTabs.tsx";
import { ownerSections, publicSections, type Section } from "./profile-sections.ts";
import { ProfileCalls } from "./ProfileCalls.tsx";
import { ProfileLaunches } from "./ProfileLaunches.tsx";
import { ProfilePositions } from "./ProfilePositions.tsx";
import { ProfileTheses } from "./ProfileTheses.tsx";
import { AMOUNTS_HIDDEN, ProfileTrades } from "./ProfileTrades.tsx";
import type { OwnPortfolio, ProfileRead } from "./use-profile-read.ts";
import type { ProfileWallets } from "./use-profile-wallets.ts";

const ProfileOrders = lazy(() => import("#web/components/launchpad/trade/orders/OrderBook.tsx"));

/** The tab each profile was left on, for this visit (the route never carries it). */
const remembered = new Map<string, Section>();
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

function useSection(callsign: string, own: boolean) {
  const key = (own ? "own:" : "visitor:") + callsign;
  const section = useSyncExternalStore(subscribe, () => remembered.get(key) ?? "positions", () => "positions" as const);
  function select(next: Section) {
    remembered.set(key, next);
    for (const listener of listeners) listener();
  }
  return { section, select };
}

/** Your open orders. They belong to the wallet in the header, which is the one that can cancel them. */
function Orders({ active, hidden, loading, selected }: Readonly<{ active?: string; hidden: boolean; loading: boolean; selected: string }>) {
  if (hidden) return <OrdersFrame empty={AMOUNTS_HIDDEN} />;
  if (selected && selected !== active) return <OrdersFrame empty={<EmptyState compact title={`Switch to ${shortAddress(selected)} to see its orders`} />} />;
  return loading ? <OrdersFrame /> : <Suspense fallback={<OrdersFrame />}><ProfileOrders /></Suspense>;
}

/** The tabs this reader may open, and the one they are on. */
function useTabs(callsign: string, own: boolean, withheld: boolean | undefined) {
  const { section, select } = useSection(callsign, own);
  if (own) return { section, select, tabs: ownerSections };
  if (withheld) return { section: publicSections.includes(section) ? section : publicSections[0]!, select, tabs: publicSections };
  return { section, select };
}

/** What they hold, traded, wrote, launched and called, for the wallets the page shows. */
export function ProfileTabs({ callsign, own, loading, nowMs, hidden, wallets, read, portfolio }: Readonly<{
  callsign: string;
  own: boolean;
  /** The page's shape before it knows who reads it: every tab waits. */
  loading: boolean;
  nowMs: number;
  hidden: boolean;
  wallets: ProfileWallets;
  read: ProfileRead;
  /** The header wallet's own controls, on your page. */
  portfolio?: OwnPortfolio;
}>) {
  const { section, select, tabs } = useTabs(callsign, own, read.withheld);
  const pnl = read.pnl.status === "ready" ? read.pnl.value : undefined;
  const { selected, addresses } = wallets;
  const trade = own ? { portfolio, shown: !selected || selected === portfolio?.address, several: !selected && addresses.length > 1 } : undefined;
  return <ActivityTabs section={section} select={select} tabs={tabs}>
    {section === "positions" ? <ProfilePositions callsign={read.unlinked ? undefined : callsign} hidden={hidden} read={read} trade={trade} wallet={selected || undefined} /> : null}
    {section === "trades" ? <ProfileTrades hidden={hidden} nowMs={nowMs} pnl={pnl} wallets={wallets} /> : null}
    {section === "theses" ? <ProfileTheses callsign={loading ? null : callsign} /> : null}
    {section === "launches" ? <ProfileLaunches nowMs={nowMs} wallets={wallets} /> : null}
    {section === "calls" ? <ProfileCalls callsign={callsign} loading={loading} nowMs={nowMs} /> : null}
    {section === "orders" ? <Orders active={portfolio?.address} hidden={hidden} loading={loading} selected={selected} /> : null}
  </ActivityTabs>;
}
