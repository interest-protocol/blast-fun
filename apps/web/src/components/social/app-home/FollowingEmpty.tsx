"use client";

import { HomeGridEmpty } from "#web/components/blast-ui/blocks/home/BlastGirlDance.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";

/** The empty Following list's line: follow someone, or your traders' next buys land here. */
export const FOLLOWING_EMPTY = { none: "Follow traders to ride their buys", quiet: "Your traders' next buys land here" } as const;

/** Trending with the Following chip on and no coin to show: the next move, and a way back to every coin. */
export function FollowingEmpty({ why, onAll }: Readonly<{ why: keyof typeof FOLLOWING_EMPTY; onAll: () => void }>) {
  return <HomeGridEmpty action={<KitButton onClick={onAll} size="sm" variant="primary">All coins</KitButton>} title={FOLLOWING_EMPTY[why]} />;
}
