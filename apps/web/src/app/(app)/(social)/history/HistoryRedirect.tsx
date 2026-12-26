"use client";

import { redirect } from "next/navigation";

import { HistoryFrame } from "#web/components/blast-ui/blocks/profile/tool-frames.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { PageHeader } from "#web/components/blast-ui/PageHeader.tsx";
import { profilePath, SETTINGS_PATH } from "#web/components/blast-ui/nav.ts";
import { ProfileHistory } from "../crew/_profile/ProfileHistory.tsx";
import { useSocialAccount } from "#web/components/social/use-social-account.ts";

/** Old bookmarks follow the current account without storing a viewer-specific redirect. */
export function HistoryRedirect() {
  const { status, account, refresh } = useSocialAccount();
  if (status === "loading") return <><PageHeader title="History" /><HistoryFrame /></>;
  if (status === "error") return <EmptyState role="alert" title="Your profile couldn’t load"
    action={<KitButton size="sm" onClick={refresh}>Try again</KitButton>} />;
  if (status === "signed_out") return <ProfileHistory initialTab="coins" />;
  redirect(account?.callsign ? profilePath(account.callsign) + "#history" : SETTINGS_PATH);
}
