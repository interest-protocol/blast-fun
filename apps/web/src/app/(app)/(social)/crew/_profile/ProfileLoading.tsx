"use client";

import { useParams } from "next/navigation";
import { useState } from "react";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { useExpectedOwner } from "#web/components/social/profile/use-profile-data.ts";
import type { ProfileScreenProfile } from "./ProfileScreen";
import { ProfileSkeleton } from "./ProfileSkeleton";

export function ProfileLoading() {
  const callsign = useParams<{ callsign: string }>()?.callsign;
  const own = useExpectedOwner(callsign);
  const client = useAppQueryClient();
  const [nowMs] = useState(() => Date.now());
  const cached = callsign ? client.getQueryData<ProfileScreenProfile>(queryKeys.profiles.detail(callsign)) : undefined;
  return <ProfileSkeleton profile={cached} callsign={callsign ?? ""} nowMs={nowMs} own={own} />;
}
