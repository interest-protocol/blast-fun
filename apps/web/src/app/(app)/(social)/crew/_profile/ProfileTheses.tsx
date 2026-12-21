"use client";

import { KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { HelmetMark } from "#web/components/blast-ui/Icons.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { socialProfileItemsPath } from "@blast/core/web/contracts/profiles.ts";
import { ProfileActivity } from "#web/components/social/post/own-profile-activity.ts";
import { FeedList } from "#web/components/social/FeedList.tsx";

export function ProfileTheses({ callsign, nowMs, own }: Readonly<{ callsign: string; nowMs: number; own: boolean }>) {
  return (
    <ProfileActivity value={{ callsign, own }}>
      <FeedList
        empty={<EmptyState icon={<HelmetMark />} title="No theses yet"
          action={<KitButtonLink href="/presale" size="sm">Browse presales</KitButtonLink>} />}
        endpoint={socialProfileItemsPath(callsign)}
        heading={`@${callsign}'s theses`}
        initial={null}
        nowMs={nowMs}
      />
    </ProfileActivity>
  );
}
