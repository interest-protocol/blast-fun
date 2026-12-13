"use client";

import type { SocialPresalePerson } from "@blast/core/web/contracts/presales.ts";

import { AccountAvatar } from "./AccountAvatar";

const avatarSize = { 18: "av s18", 26: "av s26", 30: "av s30", 34: "av s34" } as const;

export function PersonAvatar({ person, size }: Readonly<{ person: Pick<SocialPresalePerson, "callsign" | "avatar_url">; size: 18 | 26 | 30 | 34 }>) {
  return (
    <span aria-hidden="true" className={avatarSize[size]} data-person-avatar="">
      <AccountAvatar accountId={person.callsign} avatarUrl={person.avatar_url} size={size} />
    </span>
  );
}
