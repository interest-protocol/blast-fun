"use client";

import { DiagnosticText } from "#web/components/blast-ui/DiagnosticText.tsx";
import { diagnosticMessage } from "#web/lib/errors.ts";
import { PendingPanel } from "#web/components/blast-ui/PendingPanel.tsx";
import { SkeletonRows } from "#web/components/blast-ui/kit/KitSkeleton.tsx";
import { HistorySkeleton } from "#web/components/blast-ui/blocks/profile/HistoryRow.tsx";
import { VestingRecordSkeleton } from "#web/components/blast-ui/blocks/profile/VestingRecord.tsx";
import { unstable_rethrow } from "next/navigation";
import { Component, lazy, Suspense, useEffect, useRef, type ReactNode } from "react";
import type { useProfileTool } from "#web/components/social/profile/profile-tool.ts";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { VestingHeader } from "./VestingHeader.tsx";
import { PageHeader } from "#web/components/blast-ui/PageHeader.tsx";

const Vesting = lazy(() => import("./ProfileVesting.tsx"));
const Presales = lazy(() => import("./ProfilePresales.tsx"));
const Theses = lazy(() => import("./ProfileTabs.tsx").then(m => ({ default: m.ProfileTheses })));
const History = lazy(() => import("./ProfileHistory.tsx").then(m => ({ default: m.ProfileHistory })));
const Wallet = lazy(() => import("#web/components/social/settings/WalletCard.tsx").then(m => ({ default: m.SettingsWalletCard })));
const Settings = lazy(() => import("#web/components/social/settings/SettingsScreen.tsx").then(m => ({ default: m.SettingsScreen })));
const Invites = lazy(() => import("#web/components/social/referrals/InvitesPage.tsx").then(m => ({ default: m.InvitesPage })));
const Claims = lazy(() => import("#web/app/(app)/(social)/claims/ClaimsScreen.tsx").then(m => ({ default: m.ClaimsScreen })));

class ToolBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError(error: unknown) {
    unstable_rethrow(error);
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return <div role="alert">
      <DiagnosticText message={diagnosticMessage("This section could not load.", { code: "section_unavailable" })} />
      <KitButton size="sm" variant="text" onClick={() => window.location.reload()}>Reload</KitButton>
    </div>;
  }
}

const TITLES: Record<NonNullable<ReturnType<typeof useProfileTool>>, string> = {
  "#history": "History", "#presales": "Presales", "#theses": "Theses", "#settings": "Settings",
  "#invites": "Invites", "#vesting": "My vestings", "#claims": "Claims",
};

/** While a menu page's code arrives: its title where the title will be and rows in its rows' shape, so it lands without a jump. */
function ToolSkeleton({ tool }: Readonly<{ tool: NonNullable<ReturnType<typeof useProfileTool>> }>) {
  const label = "Loading " + TITLES[tool].toLowerCase();
  return <>
    {tool === "#vesting" ? <VestingHeader /> : <PageHeader title={TITLES[tool]} />}
    {tool === "#history" ? <HistorySkeleton label={label} />
      : tool === "#vesting" ? <VestingRecordSkeleton label={label} />
      : <SkeletonRows label={label} />}
  </>;
}

export function ProfileTools({ tool, nowMs, callsign, address }: Readonly<{ tool: NonNullable<ReturnType<typeof useProfileTool>>; nowMs: number; callsign: string; address?: string }>) {
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    panel.current?.focus({ preventScroll: true });
    // Every menu page starts at the top, as Profile does, so moving between them never jumps.
    window.scrollTo({ top: 0, behavior: "instant" });
  }, [tool]);

  return (
    <section aria-label="Profile tools" ref={panel} tabIndex={-1}>
      <ToolBoundary key={tool}>
        <Suspense fallback={<ToolSkeleton tool={tool} />}>
          {tool === "#history" ? <History nowMs={nowMs} address={address} /> : null}
          {tool === "#presales" ? <><PageHeader title="Presales" /><Presales callsign={callsign} nowMs={nowMs} own /></> : null}
          {tool === "#theses" ? <><PageHeader title="Theses" /><Theses callsign={callsign} nowMs={nowMs} own /></> : null}
          {tool === "#settings" ? <><PageHeader title="Settings" /><Settings /><Suspense fallback={<PendingPanel label="Reading wallet" />}><Wallet /></Suspense></> : null}
          {tool === "#invites" ? <Invites embedded /> : null}
          {tool === "#vesting" ? <Vesting /> : null}
          {tool === "#claims" ? <Claims embedded nowMs={nowMs} /> : null}
        </Suspense>
      </ToolBoundary>
    </section>
  );
}
