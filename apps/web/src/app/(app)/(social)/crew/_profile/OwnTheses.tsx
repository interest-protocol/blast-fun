"use client";

import { EmptyActivity } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import { LatestTrades } from "#web/components/blast-ui/blocks/home/posts/PostsFrame.tsx";
import { socialProfileItemsPath } from "@blast/core/web/contracts/profiles.ts";
import { ProfileActivity } from "#web/components/social/post/own-profile-activity.ts";
import { FeedList } from "#web/components/social/FeedList.tsx";
import { ProfileTheses } from "./ProfileTheses.tsx";

/** Your theses and how they did, then your trades and presales with the words on them. */
export function OwnTheses({ callsign, nowMs }: Readonly<{ callsign: string; nowMs: number }>) {
  return <>
    <ProfileTheses callsign={callsign} />
    <LatestTrades level={2} />
    <ProfileActivity value={{ callsign, own: true }}>
      <FeedList empty={<EmptyActivity title="No trades yet" />} endpoint={socialProfileItemsPath(callsign)} heading="Your trades" initial={null} nowMs={nowMs} />
    </ProfileActivity>
  </>;
}
