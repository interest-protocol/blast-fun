"use client";

import { ProfileHistory } from "#web/app/(app)/(social)/crew/_profile/ProfileHistory.tsx";
import { lazy, Suspense, useSyncExternalStore } from "react";

import { SegTabs } from "#web/components/blast-ui/kit/Seg.tsx";
import { HelmetMark } from "#web/components/blast-ui/Icons.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { ProfileListNote, ProfileSections } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import { socialProfileItemsPath } from "@blast/core/web/contracts/profiles.ts";
import type { SocialPortfolio } from "@blast/core/web/contracts/portfolio.ts";

import type { SocialPnl } from "@blast/core/web/contracts/pnl.ts";
import type { PositionPortfolio } from "#web/app/(app)/(social)/crew/_profile/ProfilePositions.tsx";
import { CopyAddress } from "#web/components/blast-ui/CopyAddress.tsx";
import { useHomeHeaderWallet } from "../app-home/use-trading-portfolio.ts";
import { OwnProfileActivity } from "../post/own-profile-activity";
import { FeedList } from "../FeedList";
import { OwnPositions, PublicPositions } from "#web/app/(app)/(social)/crew/_profile/ProfilePositions.tsx";
import type { Loadable } from "./use-profile-data";

const Presales = lazy(() => import("#web/app/(app)/(social)/crew/_profile/ProfilePresales.tsx"));
const PANEL = "profile-section";
const TABS = [
  { value: "positions", label: "Positions", id: "profile-tab-positions", "aria-controls": PANEL },
  { value: "history", label: "History", id: "profile-tab-history", "aria-controls": PANEL },
  { value: "presales", label: "Presales", id: "profile-tab-presales", "aria-controls": PANEL },
  { value: "posts", label: "Posts", id: "profile-tab-posts", "aria-controls": PANEL },
] as const;
export type ProfileTab = (typeof TABS)[number]["value"];

/** Whose positions this page shows, and on whose terms; null when there are none to show. */
export type ProfileHoldings =
  | Readonly<{ kind: "own"; portfolio?: PositionPortfolio; pnl: Loadable<SocialPnl>; callsign: string }>
  | Readonly<{ kind: "public"; name: string; retry?: () => void; hidden?: boolean; portfolio: Loadable<SocialPortfolio> }>;

/** The tab each profile was left on, for this visit (the route never carries it). */
const remembered = new Map<string, ProfileTab>();
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

function PositionsAddress() {
  const { wallet } = useHomeHeaderWallet();
  return wallet ? <CopyAddress copyLabel="Copy your address" inline value={wallet.address} /> : null;
}

export function ProfileTabs({ callsign, holdings, nowMs, own, loading = false }: Readonly<{
  callsign: string;
  holdings: ProfileHoldings | null;
  nowMs: number;
  own: boolean;
  loading?: boolean;
}>) {
  const first: ProfileTab = holdings ? "positions" : "posts";
  const saved = useSyncExternalStore(subscribe, () => remembered.get(callsign) ?? first, () => first);
  const shown = TABS.filter((item) => item.value === "posts" || item.value === "presales" || (item.value === "history" ? own : Boolean(holdings)));
  const tab = shown.some((item) => item.value === saved) ? saved : first;
  // While the viewer is still being resolved the row keeps its shape but takes no press.
  const items = loading ? shown.map((item) => ({ ...item, disabled: true })) : shown;
  function select(next: ProfileTab) {
    remembered.set(callsign, next);
    for (const listener of listeners) listener();
  }
  return (
    <>
      <ProfileSections
        filter={!loading && tab === "positions" && holdings?.kind === "own" ? <PositionsAddress /> : null}
        tabs={<SegTabs aria-label="Profile sections" fit items={items} onValueChange={select} value={tab} />}
      />
      <section aria-labelledby={`profile-tab-${tab}`} className="k-card list" id={PANEL} role="tabpanel" tabIndex={0}>
        <SectionContent callsign={callsign} holdings={holdings} loading={loading} nowMs={nowMs} own={own} tab={tab} />
      </section>
    </>
  );
}

function HoldingsList({ holdings }: Readonly<{ holdings: ProfileHoldings }>) {
  return holdings.kind === "own" ? <OwnPositions portfolio={holdings.portfolio} pnl={holdings.pnl} callsign={holdings.callsign} />
    : <PublicPositions retry={holdings.retry} hidden={holdings.hidden} name={holdings.name} portfolio={holdings.portfolio} />;
}

function SectionContent({ callsign, holdings, loading, tab, nowMs, own }: Readonly<{
  callsign: string; holdings: ProfileHoldings | null; loading: boolean; tab: ProfileTab; nowMs: number; own: boolean;
}>) {
  if (loading) return <ProfileListNote>Reading {tab}…</ProfileListNote>;
  if (tab === "presales") return <Suspense fallback={<ProfileListNote>Reading presales…</ProfileListNote>}>
    <Presales key={callsign} callsign={callsign} nowMs={nowMs} own={own} />
  </Suspense>;
  if (tab === "history" && own) return <ProfileHistory />;
  if (tab === "positions" && holdings) return <HoldingsList holdings={holdings} />;
  return (
    <OwnProfileActivity value={own}>
      <FeedList
        empty={<EmptyState icon={<HelmetMark />} title="No posts yet">Public posts from this trader will appear here.</EmptyState>}
        endpoint={socialProfileItemsPath(callsign)}
        heading={`@${callsign}'s posts`}
        initial={null}
        nowMs={nowMs}
      />
    </OwnProfileActivity>
  );
}
