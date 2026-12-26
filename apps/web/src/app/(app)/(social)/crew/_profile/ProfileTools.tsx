"use client";

import { DiagnosticText } from "#web/components/blast-ui/DiagnosticText.tsx";
import { diagnosticMessage } from "#web/lib/errors.ts";
import { SkeletonRows } from "#web/components/blast-ui/kit/KitSkeleton.tsx";
import { HistoryFrame, PresalesFrame, VestingFrame } from "#web/components/blast-ui/blocks/profile/tool-frames.tsx";
import { unstable_rethrow } from "next/navigation";
import { Component, lazy, Suspense, useLayoutEffect, useRef, type ComponentType, type ReactNode } from "react";
import type { useProfileTool } from "#web/components/social/profile/profile-tool.ts";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { InvitesFrame, InvitesTop } from "#web/components/social/referrals/InvitesFrame.tsx";
import { VestingHeader } from "#web/components/vesting/VestingHeader.tsx";
import { PageHeader } from "#web/components/blast-ui/PageHeader.tsx";
import { showProfileStart } from "#web/components/blast-ui/nav.ts";

const Vesting = lazy(() => import("./ProfileVesting.tsx"));
const Presales = lazy(() => import("./ProfilePresales.tsx"));
const Theses = lazy(() => import("./OwnTheses.tsx").then(m => ({ default: m.OwnTheses })));
const History = lazy(() => import("./ProfileHistory.tsx").then(m => ({ default: m.ProfileHistory })));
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
      <DiagnosticText message={diagnosticMessage("This section couldn’t load.", { code: "section_unavailable" })} />
      <KitButton size="sm" variant="text" onClick={() => window.location.reload()}>Reload</KitButton>
    </div>;
  }
}

const TITLES: Record<NonNullable<ReturnType<typeof useProfileTool>>, string> = {
  "#history": "History", "#presales": "Presales", "#theses": "Theses", "#settings": "Settings",
  "#invites": "Invites", "#vesting": "Vesting", "#claims": "Claims",
};

const FRAMES: Partial<Record<keyof typeof TITLES, ComponentType>> = { "#history": HistoryFrame, "#presales": PresalesFrame, "#vesting": VestingFrame, "#invites": InvitesFrame };

/** The titles with something beside them. */
const HEADS: Partial<Record<keyof typeof TITLES, ComponentType>> = { "#vesting": VestingHeader, "#invites": InvitesTop };

/** While a menu page's code arrives: its title and its own tabs and list, so it lands without a jump. */
function ToolSkeleton({ tool }: Readonly<{ tool: keyof typeof TITLES }>) {
  const Frame = FRAMES[tool], Head = HEADS[tool];
  return <>
    {Head ? <Head /> : <PageHeader title={TITLES[tool]} />}
    {Frame ? <Frame /> : <SkeletonRows label={"Loading " + TITLES[tool].toLowerCase()} />}
  </>;
}

export function ProfileTools({ tool, nowMs, callsign, address }: Readonly<{ tool: NonNullable<ReturnType<typeof useProfileTool>>; nowMs: number; callsign: string; address?: string }>) {
  const panel = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    panel.current?.focus({ preventScroll: true });
    showProfileStart();
  }, [tool]);

  return (
    <section aria-label="Profile tools" ref={panel} tabIndex={-1}>
      <ToolBoundary key={tool}>
        <Suspense fallback={<ToolSkeleton tool={tool} />}>
          {tool === "#history" ? <History address={address} /> : null}
          {tool === "#presales" ? <><PageHeader title="Presales" /><Presales callsign={callsign} nowMs={nowMs} /></> : null}
          {tool === "#theses" ? <><PageHeader title="Theses" /><Theses callsign={callsign} nowMs={nowMs} /></> : null}
          {tool === "#settings" ? <><PageHeader title="Settings" /><Settings /></> : null}
          {tool === "#invites" ? <Invites embedded /> : null}
          {tool === "#vesting" ? <Vesting /> : null}
          {tool === "#claims" ? <Claims embedded nowMs={nowMs} /> : null}
        </Suspense>
      </ToolBoundary>
    </section>
  );
}
