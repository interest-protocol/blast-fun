"use client";
import clsx from "clsx";
import { useState, useSyncExternalStore } from "react";
const subscribe = () => () => {};
const clientReady = () => true;
const serverReady = () => false;
import { AppShell } from "../../../src/components/blast-ui/AppShell";
import { PendingPanel } from "../../../src/components/blast-ui/PendingPanel";
import { EmptyState } from "../../../src/components/blast-ui/EmptyState";
import { PageHeader } from "../../../src/components/blast-ui/PageHeader";
import { QueryProvider } from "../../../src/lib/query/provider";
import { makeQueryClient } from "../../../src/lib/query/client";
import { queryKeys } from "../../../src/lib/query/keys";
import { SocialViewerProvider } from "../../../src/components/social/SignInGate";
import {
  geist,
  geistMono,
  bricolage,
} from "../../../src/components/blast-ui/fonts";
import { ProfileAsideCards } from "../../../src/components/social/profile/ProfileAside";
import { InvitesPage } from "../../../src/components/social/referrals/InvitesPage";
import { USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import type { ReferralInvitee, ReferralReceipt } from "@blast/core/modules/social/referrals/contracts.ts";
const viewer = {
  accountId: "fixture-referrer",
  callsign: "kaleo_on_blast",
  displayName: "Kaleo",
  avatarUrl: null,
  verified: true,
};
const payment = {
  amount_atoms: "7500000000",
  digest: "4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi",
};
const monthly: readonly ReferralReceipt[] = [{
  month: "2026-11",
  payment: {
    ...payment,
    assets: [
      { coin_type: "0x2::sui::SUI", symbol: "SUI", decimals: 9, amount_atoms: "7500000001" },
      { coin_type: "0x44f838219cf67b058f3b37907b655f226153c18e33dfcd0da559a844fea9b1c1::usdsui::USDSUI", symbol: "USDSUI", decimals: 6, amount_atoms: "24356789" },
      { coin_type: USDC_COIN_TYPE, symbol: "USDC", decimals: 6, amount_atoms: "1740000" },
      { coin_type: "0xdeeb7a4662eec9f2f3def03fb937a663dddaa2e215b8078a284d026b7946c270::deep::DEEP", symbol: "DEEP", decimals: 6, amount_atoms: "2629102" },
    ],
  },
}];

const invitees: readonly ReferralInvitee[] = [
  { id: "10000000-0000-4000-8000-000000000001", callsign: "mira", display_name: "Mira Chen", avatar_url: null, x_handle: null, joined_at_ms: Date.UTC(2026, 10, 28) },
  { id: "10000000-0000-4000-8000-000000000002", callsign: "sol", display_name: "Sol Rivera", avatar_url: null, x_handle: null, joined_at_ms: Date.UTC(2026, 10, 21) },
  { id: "10000000-0000-4000-8000-000000000003", callsign: "northstar", display_name: "North Star Trading Collective", avatar_url: null, x_handle: null, joined_at_ms: Date.UTC(2026, 10, 14) },
  { id: "10000000-0000-4000-8000-000000000004", callsign: null, display_name: "Ari", avatar_url: null, x_handle: "ari", joined_at_ms: Date.UTC(2026, 9, 24) },
  { id: "10000000-0000-4000-8000-000000000005", callsign: null, display_name: null, avatar_url: null, x_handle: null },
];

export function ReferralFixture({
  view = "invites",
  theme = "light",
  state = "ready",
}: Readonly<{ view?: string; theme?: string; state?: string }>) {
  const [client] = useState(() => {
    const client = makeQueryClient({ defaultOptions: { queries: { refetchOnMount: false } } });
    client.setQueryData(queryKeys.me.referralMonths(viewer.callsign), {
      months: state === "empty" ? [] : state === "precision" ? [
        { month: "2026-12", payment: { ...payment, amount_atoms: "12780000001" } },
      ] : monthly,
    });
    client.setQueryData(queryKeys.me.referralLink(viewer.callsign), { referral_code: state === "long-link" ? "long_referral_code_1" : "cryptokaleo" });
    client.setQueryData(queryKeys.me.invitees(viewer.callsign), {
      pages: [{ invitees: state === "empty" ? [] : invitees, next_cursor: state === "empty" ? null : invitees.at(-1)?.id }],
      pageParams: [null],
    });
    return client;
  });
  const hydrated = useSyncExternalStore(subscribe, clientReady, serverReady);
  const unavailable = state === "loading" || state === "error";
  return (
    <div
      className={clsx(geist.variable, geistMono.variable, bricolage.variable)}
      data-fixture-hydrated={hydrated}
      data-fixture-view={view}
      data-fixture-state={state}
      data-blast-ui=""
      data-theme={theme}
    >
      <QueryProvider client={client}>
        <AppShell
          signedIn
          viewer={viewer}
          portfolio={{ status: "unavailable" }}
          signInHref="/sign-in"
        >
          {view === "profile" || unavailable ? <PageHeader title={view === "profile" ? "Your profile" : "Invites"} /> : null}
          {view === "profile" ? (
            <div style={{ maxWidth: "18.75rem" }}>
              <ProfileAsideCards
                calls={null}
                firstName={viewer.displayName}
                hidden={false}
                me={{ created: [], positions: [], watchlist: [], coins: [], vestings: [] }}
                nowMs={Date.UTC(2026, 11, 1)}
                own
              />
            </div>
          ) : state === "loading" ? (
            <PendingPanel framed label="Loading referral payments" />
          ) : state === "error" ? (
            <EmptyState framed role="alert" title="Referral payments couldn’t load" />
          ) : (
            <SocialViewerProvider callsign={viewer.callsign} signedIn>
              <InvitesPage />
            </SocialViewerProvider>
          )}
        </AppShell>
      </QueryProvider>
    </div>
  );
}
