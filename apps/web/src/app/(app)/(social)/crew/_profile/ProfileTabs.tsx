"use client";

import { lazy, Suspense, useSyncExternalStore } from "react";
import { SkeletonRows } from "#web/components/blast-ui/kit/KitSkeleton.tsx";
import { ActivityTabs, type Section } from "./ActivityTabs.tsx";
import { ProfileCalls } from "./ProfileCalls.tsx";
import { ProfileLaunches } from "./ProfileLaunches.tsx";
import { ProfilePositions } from "./ProfilePositions.tsx";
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

/** What they hold, traded, launched and called, for the wallets the page shows. */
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
  const { section, select } = useSection(callsign, own);
  const pnl = read.pnl.status === "ready" ? read.pnl.value : undefined;
  const { selected } = wallets;
  return <ActivityTabs section={section} select={select} orders={own}>
    {section === "positions" ? <ProfilePositions callsign={callsign} hidden={hidden} read={read}
      trade={own ? { portfolio, shown: !selected || selected === portfolio?.address } : undefined} /> : null}
    {section === "trades" ? <ProfileTrades hidden={hidden} nowMs={nowMs} pnl={pnl} wallets={wallets} /> : null}
    {section === "launches" ? <ProfileLaunches nowMs={nowMs} wallets={wallets} /> : null}
    {section === "calls" ? <ProfileCalls callsign={callsign} loading={loading} nowMs={nowMs} /> : null}
    {section === "orders" ? hidden ? AMOUNTS_HIDDEN
      : loading ? <SkeletonRows label="Loading orders" count={5} />
      : <Suspense fallback={<SkeletonRows label="Loading orders" count={5} />}><ProfileOrders /></Suspense> : null}
  </ActivityTabs>;
}
