"use client";

import { lazy, Suspense, useEffect, useRef } from "react";
import type { useProfileTool } from "./profile-tool";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { PageHeader } from "#web/components/blast-ui/PageHeader.tsx";

const Settings = lazy(() => import("../settings/SettingsScreen").then(m => ({ default: m.SettingsScreen })));
const Invites = lazy(() => import("../referrals/InvitesPage").then(m => ({ default: m.InvitesPage })));
const Claims = lazy(() => import("../portfolio/ClaimsScreen").then(m => ({ default: m.ClaimsScreen })));

export function ProfileTools({ tool, nowMs }: Readonly<{ tool: NonNullable<ReturnType<typeof useProfileTool>>; nowMs: number }>) {
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    panel.current?.focus({ preventScroll: true });
    panel.current?.scrollIntoView({ block: "nearest" });
  }, [tool]);

  function back() {
    window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
    window.dispatchEvent(new Event("hashchange"));
    document.querySelector<HTMLAnchorElement>(`[data-profile-board] a[href="${tool}"]`)?.focus();
  }

  return (
    <section aria-label="Profile tools" ref={panel} tabIndex={-1}>
      <KitButton onClick={back} size="sm" variant="text">← Back to profile</KitButton>
      <Suspense fallback={<p role="status">Loading {tool.slice(1)}…</p>}>
        {tool === "#settings" ? <><PageHeader title="Settings" /><Settings /></> : null}
        {tool === "#invites" ? <Invites embedded /> : null}
        {tool === "#claims" ? <Claims embedded nowMs={nowMs} /> : null}
      </Suspense>
    </section>
  );
}
