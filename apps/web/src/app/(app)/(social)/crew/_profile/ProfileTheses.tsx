"use client";

import { HelmetMark } from "#web/components/blast-ui/Icons.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { socialProfileItemsPath } from "@blast/core/web/contracts/profiles.ts";
import { OwnProfileActivity } from "#web/components/social/post/own-profile-activity.ts";
import { FeedList } from "#web/components/social/FeedList.tsx";

export function ProfileTheses({ callsign, nowMs, own }: Readonly<{ callsign: string; nowMs: number; own: boolean }>) {
  return (
    <OwnProfileActivity value={own}>
      <FeedList
        empty={<EmptyState icon={<HelmetMark />} title="No theses yet" />}
        endpoint={socialProfileItemsPath(callsign)}
        heading={`@${callsign}'s posts`}
        initial={null}
        nowMs={nowMs}
      />
    </OwnProfileActivity>
  );
}
