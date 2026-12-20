"use client";

import { redirect } from "next/navigation";

import { HistorySkeleton } from "#web/components/blast-ui/blocks/profile/HistoryRow.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { HISTORY_PATH, profilePath, SETTINGS_PATH } from "#web/components/blast-ui/nav.ts";
import { signInHref } from "#web/components/social/sign-in-gate.ts";
import { useSocialAccount } from "#web/components/social/use-social-account.ts";

/** Old bookmarks follow the current account without storing a viewer-specific redirect. */
export function HistoryRedirect() {
  const { status, account, refresh } = useSocialAccount();
  if (status === "loading") return <HistorySkeleton />;
  if (status === "error") return <EmptyState role="alert" title="Couldn’t load your profile"
    action={<KitButton size="sm" onClick={refresh}>Retry</KitButton>} />;
  if (status === "signed_out") redirect(signInHref(HISTORY_PATH));
  redirect(account?.callsign ? profilePath(account.callsign) + "#history" : SETTINGS_PATH);
}
