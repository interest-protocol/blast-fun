"use client";

import toolbar from "#web/components/blast-ui/kit/Toolbar.module.css";
import { lazy, Suspense, useSyncExternalStore } from "react";

import { SegTabs } from "#web/components/blast-ui/kit/Seg.tsx";
import { HelmetMark } from "#web/components/blast-ui/Icons.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { ProfileListNote, ProfileSections } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import { socialProfileItemsPath } from "@blast/core/web/contracts/profiles.ts";
import type { SocialPortfolio } from "@blast/core/web/contracts/portfolio.ts";

import type { SocialPnl } from "@blast/core/web/contracts/pnl.ts";
import type { PositionPortfolio } from "./ProfilePositions.tsx";
import { OwnProfileActivity, ProfileFeedCallsign } from "#web/components/social/post/own-profile-activity.ts";
import { FeedList } from "#web/components/social/FeedList.tsx";
import { OwnPositions, PublicPositions } from "./ProfilePositions.tsx";
import type { Loadable } from "#web/components/social/profile/use-profile-data.ts";

const Trades = lazy(() => import("./ProfileTrades.tsx"));
const Presales = lazy(() => import("./ProfilePresales.tsx"));
const PANEL = "profile-section";
const TABS = [
  { value: "trades", label: "Trades", id: "profile-tab-trades", "aria-controls": PANEL },
  { value: "positions", label: "Portfolio", id: "profile-tab-positions", "aria-controls": PANEL },
  { value: "presales", label: "Presales", id: "profile-tab-presales", "aria-controls": PANEL },
  { value: "posts", label: "Theses", id: "profile-tab-posts", "aria-controls": PANEL },
] as const;
type TradeScope = Readonly<{ pnl: Loadable<SocialPnl>; shared: boolean; hidden: boolean }>;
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

export function ProfileTabs({ trades, preview, callsign, holdings, nowMs, own, loading = false }: Readonly<{
  callsign: string;
  holdings: ProfileHoldings | null;
  nowMs: number;
  own: boolean;
  loading?: boolean;
  preview?: boolean;
  trades?: TradeScope;
}>) {
  const first: ProfileTab = !holdings ? "posts" : !own && trades ? "trades" : "positions";
  const key = (own ? "own:" : "visitor:") + callsign;
  const saved = useSyncExternalStore(subscribe, () => remembered.get(key) ?? first, () => first);
  const shown = TABS.filter(item => item.value === "trades" ? !!trades : item.value !== "positions" || !!holdings);
  const tab = shown.some((item) => item.value === saved) ? saved : first;
  // While the viewer is still being resolved the row keeps its shape but takes no press.
  const items = loading ? shown.map((item) => ({ ...item, disabled: true })) : shown;
  function select(next: ProfileTab) {
    remembered.set(key, next);
    for (const listener of listeners) listener();
  }
  return (
    <>
      <ProfileSections
        tabs={<SegTabs className={toolbar.control} aria-label="Profile sections" fit items={items} onValueChange={select} value={tab} />}
      />
      <section aria-labelledby={`profile-tab-${tab}`} id={PANEL} role="tabpanel" tabIndex={0}>
        <SectionContent trades={trades} preview={preview} callsign={callsign} holdings={holdings} loading={loading} nowMs={nowMs} own={own} tab={tab} />
      </section>
    </>
  );
}

export function HoldingsList({ holdings }: Readonly<{ holdings: ProfileHoldings }>) {
  return holdings.kind === "own" ? <OwnPositions portfolio={holdings.portfolio} pnl={holdings.pnl} callsign={holdings.callsign} />
    : <PublicPositions retry={holdings.retry} hidden={holdings.hidden} name={holdings.name} portfolio={holdings.portfolio} />;
}

function SectionContent({ trades, preview, callsign, holdings, loading, tab, nowMs, own }: Readonly<{
  trades?: TradeScope; preview?: boolean; callsign: string; holdings: ProfileHoldings | null; loading: boolean; tab: ProfileTab; nowMs: number; own: boolean;
}>) {
  if (loading) return <ProfileListNote>Reading {tab}…</ProfileListNote>;
  if (tab === "trades" && trades) return <Suspense fallback={<ProfileListNote>Reading trades…</ProfileListNote>}>
    <Trades key={callsign} callsign={callsign} nowMs={nowMs} own={own} {...trades} />
  </Suspense>;
  if (tab === "presales") return <Suspense fallback={<ProfileListNote>Reading presales…</ProfileListNote>}>
    <Presales preview={preview} key={callsign} callsign={callsign} nowMs={nowMs} own={own} />
  </Suspense>;
  if (tab === "positions" && holdings) return <HoldingsList holdings={holdings} />;
  return <ProfileTheses callsign={callsign} nowMs={nowMs} own={own} />;
}

/** The account's theses: a visitor's tab, the owner's Theses page. */
export function ProfileTheses({ callsign, nowMs, own }: Readonly<{ callsign: string; nowMs: number; own: boolean }>) {
  return (
    <OwnProfileActivity value={own}>
      <ProfileFeedCallsign value={callsign}>
        <FeedList
          empty={<EmptyState icon={<HelmetMark />} title="No theses yet">{own ? "Theses you post on a coin appear here." : "Public theses from this trader will appear here."}</EmptyState>}
          endpoint={socialProfileItemsPath(callsign)}
          heading={`@${callsign}'s posts`}
          initial={null}
          nowMs={nowMs}
        />
      </ProfileFeedCallsign>
    </OwnProfileActivity>
  );
}
