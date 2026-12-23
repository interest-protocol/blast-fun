"use client";

import { EmptyActivity } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import { socialProfileItemsPath } from "@blast/core/web/contracts/profiles.ts";
import { ProfileActivity } from "#web/components/social/post/own-profile-activity.ts";
import { FeedList } from "#web/components/social/FeedList.tsx";

export function ProfileTheses({ callsign, nowMs, own, emptyTitle = "No theses yet" }: Readonly<{ callsign: string; nowMs: number; own: boolean; emptyTitle?: string | false }>) {
  return (
    <ProfileActivity value={{ callsign, own }}>
      <FeedList
        empty={emptyTitle && <EmptyActivity title={emptyTitle} />}
        endpoint={socialProfileItemsPath(callsign)}
        heading={`@${callsign}'s theses`}
        initial={null}
        nowMs={nowMs}
      />
    </ProfileActivity>
  );
}
