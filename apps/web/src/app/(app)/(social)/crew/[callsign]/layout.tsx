import { headers } from "next/headers";
import { setTimeout as wait } from "node:timers/promises";
import type { ReactNode } from "react";

import { isProfileCallsign } from "@blast/core/modules/social/contracts/profiles.ts";
import { profileOf } from "./profile-reads";

/** A slow read gives the page's skeleton its turn. */
const FIRST_FRAME_WAIT_MS = 1_000;

/** Waits for a read, but no longer than `ms`. The page itself answers for one that failed. */
async function settled(read: Promise<unknown>, ms: number) {
  const timer = new AbortController();
  await Promise.race([read, wait(ms, undefined, { signal: timer.signal })]).catch(() => null);
  timer.abort();
}

/**
 * A full page load waits here for the profile, so its first frame has the cover, the name and the links at their own
 * height, and nothing under them moves. The page asks for the same read, once per request. Inside the app the
 * browser asks for data only ("empty") and shows the skeleton at once. Followers and Following start from the same read.
 */
export default async function ProfileLayout({ params, children }: Readonly<{ params: Promise<{ callsign: string }>; children: ReactNode }>) {
  const { callsign } = await params;
  if (isProfileCallsign(callsign) && (await headers()).get("sec-fetch-dest") !== "empty") {
    await settled(profileOf(callsign), FIRST_FRAME_WAIT_MS);
  }
  return children;
}
