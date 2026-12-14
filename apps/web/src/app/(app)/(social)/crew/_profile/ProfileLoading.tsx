"use client";

import { useParams } from "next/navigation";
import { useState } from "react";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { useSocialViewer } from "#web/components/social/SignInGate.tsx";
import type { ProfileScreenProfile } from "./ProfileScreen";
import { ProfileSkeleton } from "./ProfileSkeleton";

export function ProfileLoading() {
  const callsign = useParams<{ callsign: string }>()?.callsign;
  const viewer = useSocialViewer();
  const client = useAppQueryClient();
  const [nowMs] = useState(() => Date.now());
  const cached = callsign ? client.getQueryData<ProfileScreenProfile>(queryKeys.profiles.detail(callsign)) : undefined;
  const own = viewer.sessionPending || viewer.signedIn && !viewer.callsign ? null : viewer.signedIn && viewer.callsign === callsign;
  return <ProfileSkeleton profile={cached} callsign={callsign ?? ""} nowMs={nowMs} own={own} />;
}
