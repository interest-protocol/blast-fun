"use client";

/*
 * The profile's sections: Positions and Posts, your money and your social half on one screen.
 *
 * History -- trades, claims and transfers with Export CSV -- joins them when there is a read to
 * fill it: today the only trades read is per coin, so an account-wide list does not exist yet. A
 * tab that cannot answer is not drawn.
 */
import { useSyncExternalStore } from "react";

import { SegTabs } from "#web/components/blast-ui/kit/Seg.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { ProfileListNote, ProfileSections } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import { socialProfileItemsPath } from "@blast/core/web/contracts/profiles.ts";
import type { SocialPortfolio } from "@blast/core/web/contracts/portfolio.ts";

import { CopyAddress } from "#web/components/blast-ui/CopyAddress.tsx";
import { useHomeHeaderWallet } from "../app-home/use-trading-portfolio.ts";
import { OwnProfileActivity } from "../post/own-profile-activity";
import { FeedList } from "../FeedList";
import { OwnPositions, PublicPositions } from "./ProfilePositions";
import type { Loadable } from "./use-profile-data";

const PANEL = "profile-section";
const TABS = [
  { value: "positions", label: "Positions", id: "profile-tab-positions", "aria-controls": PANEL },
  { value: "posts", label: "Posts", id: "profile-tab-posts", "aria-controls": PANEL },
] as const;
export type ProfileTab = (typeof TABS)[number]["value"];

/** Whose positions this page shows, and on whose terms; null when there are none to show. */
export type ProfileHoldings =
  | Readonly<{ kind: "own"; trading: boolean }>
  | Readonly<{ kind: "public"; name: string; portfolio: Loadable<SocialPortfolio> }>;

/** The tab each profile was left on, for this visit (the route never carries it). */
const remembered = new Map<string, ProfileTab>();
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/**
 * Which address the positions are. The record above sums every wallet linked to the account, while
 * this list is the one address the header pill shows (Jose, 2026-12-11: the social half belongs to
 * the account, the money half to the address), so the page says which is which instead of leaving
 * the trader to reconcile two figures. It reads the pill's own hook, so it cannot name a different
 * address and costs no further request.
 */
function PositionsAddress() {
  const { wallet } = useHomeHeaderWallet();
  return wallet ? <CopyAddress copyLabel="Copy your address" inline value={wallet.address} /> : null;
}

export function ProfileSectionsCard({ callsign, holdings, nowMs, own, loading = false }: Readonly<{
  callsign: string;
  holdings: ProfileHoldings | null;
  nowMs: number;
  own: boolean;
  loading?: boolean;
}>) {
  const first: ProfileTab = holdings ? "positions" : "posts";
  const saved = useSyncExternalStore(subscribe, () => remembered.get(callsign) ?? first, () => first);
  const tab = !holdings && saved === "positions" ? "posts" : saved;
  const shown = holdings ? TABS : TABS.filter((item) => item.value !== "positions");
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
      <section aria-labelledby={`profile-tab-${tab}`} className="k-card list" id={PANEL} role="tabpanel">
        {/*
          * While the route is still loading, the panel is a line in the list's own place rather
          * than the live section: a skeleton that mounted the portfolio and the feed would open
          * this page's reads before the page exists, and the first real frame draws the same line.
          */}
        {loading
          ? <ProfileListNote>{tab === "positions" ? "Reading positions…" : "Reading posts…"}</ProfileListNote>
          : tab === "positions" && holdings
          ? holdings.kind === "own"
            ? <OwnPositions trading={holdings.trading} />
            : <PublicPositions name={holdings.name} portfolio={holdings.portfolio} />
          : (
            <OwnProfileActivity value={own}>
              <FeedList
                empty={<EmptyState title="No posts yet" />}
                endpoint={socialProfileItemsPath(callsign)}
                heading={`@${callsign}'s posts`}
                initial={null}
                nowMs={nowMs}
              />
            </OwnProfileActivity>
          )}
      </section>
    </>
  );
}
