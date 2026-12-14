import { personName } from "@blast/core/web/format.ts";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { connection } from "next/server";

import { ProfileView } from "#web/app/(app)/(social)/crew/_profile/ProfileView.tsx";
import { SocialProfileUnavailable } from "#web/components/social/SocialPlaceholders.tsx";
import { requestLaunchFlags } from "#web/lib/launch-flags.server.ts";
import { recordMetric } from "@blast/core/lib/metrics.ts";
import { isProfileCallsign, profilePagePath } from "@blast/core/modules/social/contracts/profiles.ts";

import { profileOf, requestNow } from "./profile-reads";

type Params = Promise<{ callsign: string }>;

export async function generateMetadata({ params }: Readonly<{ params: Params }>): Promise<Metadata> {
  const { callsign } = await params;
  if (!isProfileCallsign(callsign)) return { title: "Page not found" };
  await connection();
  const profile = await profileOf(callsign);
  if (profile === null) return { title: "Page not found" };
  // FEATURE-MAP §0.3: `<Display name> · Blast` (the layout adds " · Blast").
  return { title: personName({ display_name: profile.display_name, callsign }, "@"), alternates: { canonical: profilePagePath(callsign) } };
}

/**
 * A Blast Account's profile, served at `/@<callsign>` (OA-4: the proxy
 * rewrites that address to this page, and `/crew/<callsign>` redirects to
 * it while the feed is on). The identity is read on the server on the replica
 * exactly as its route reads it. No viewer is read: the HTML is the same for
 * every reader. A callsign no account holds (or one that is not a callsign)
 * renders the social not-found view; a Mission Control member who never opened
 * Blast gets its account on this first read.
 */
export default async function CrewProfilePage({ params }: Readonly<{ params: Params }>) {
  const { callsign } = await params;
  if (!isProfileCallsign(callsign)) notFound();
  await connection();
  const nowMs = requestNow();
  const [profile, { trading }] = await Promise.all([
    profileOf(callsign).then((value) => ({ ok: true as const, value })).catch(() => ({ ok: false as const, value: null })),
    requestLaunchFlags(),
  ]);
  if (!profile.ok) {
    recordMetric("social.profile_page", { outcome: "error" });
    return <SocialProfileUnavailable callsign={callsign} />;
  }
  if (!profile.value) notFound();
  if (profile.value.callsign !== callsign) redirect(`/@${profile.value.callsign}`);
  return <ProfileView nowMs={nowMs} profile={profile.value} trading={trading} />;
}
