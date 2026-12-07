"use client";

import { useContext } from "react";

import type { AccountFaceCard } from "#web/components/blast-ui/blocks/home/AccountFace.tsx";
import { useCardIdentity } from "#web/components/social/card-identity-query.ts";
import { SocialAccountContext } from "#web/components/social/use-social-account.ts";

export function useViewerAvatar(): Readonly<{ src: string | null; card?: AccountFaceCard }> {
  const account = useContext(SocialAccountContext)?.account;
  const callsign = account?.callsign ?? "";
  const card = useCardIdentity(callsign);
  return {
    src: account?.avatar_url ?? null,
    card: callsign && card ? { accountId: callsign, edition: card.edition } : undefined,
  };
}
