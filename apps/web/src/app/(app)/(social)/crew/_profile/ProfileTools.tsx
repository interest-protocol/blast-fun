"use client";

import { DiagnosticText } from "#web/components/blast-ui/DiagnosticText.tsx";
import { diagnosticMessage } from "#web/lib/errors.ts";
import { PendingPanel } from "#web/components/blast-ui/PendingPanel.tsx";
import { unstable_rethrow } from "next/navigation";
import { Component, lazy, Suspense, useEffect, useRef, type ReactNode } from "react";
import type { useProfileTool } from "#web/components/social/profile/profile-tool.ts";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { PageHeader } from "#web/components/blast-ui/PageHeader.tsx";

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

export function ProfileTools({ tool, nowMs }: Readonly<{ tool: NonNullable<ReturnType<typeof useProfileTool>>; nowMs: number }>) {
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    panel.current?.focus({ preventScroll: true });
    panel.current?.scrollIntoView({ block: "nearest" });
  }, [tool]);

  function back() {
    if (window.history.state?.profileReturn) {
      window.history.back();
      return;
    }
    window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
    window.dispatchEvent(new Event("hashchange"));
  }

  return (
    <section aria-label="Profile tools" ref={panel} tabIndex={-1}>
      <KitButton onClick={back} size="sm" variant="text">← Back to profile</KitButton>
      <ToolBoundary key={tool}>
        <Suspense fallback={<PendingPanel label={"Loading " + tool.slice(1)} />}>
          {tool === "#settings" ? <><PageHeader title="Settings" /><Settings /><Suspense fallback={<PendingPanel label="Reading wallet" />}><Wallet /></Suspense></> : null}
          {tool === "#invites" ? <Invites embedded /> : null}
          {tool === "#claims" ? <Claims embedded nowMs={nowMs} /> : null}
        </Suspense>
      </ToolBoundary>
    </section>
  );
}
