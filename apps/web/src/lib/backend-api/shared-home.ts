import "server-only";

import { unstable_cache } from "next/cache";

import { appHomeSchema, type AppHome } from "@blast/core/modules/social/contracts/app-home.ts";
import { LAUNCHES_WINDOW } from "#web/components/social/app-home/app-home-model.ts";

import { readAppHomeFromBackend } from "./launches-read.ts";
import { sharedPageRead } from "./private-page-read.ts";
import { parseSocialResponse } from "#web/components/social/social-api.ts";

/** Ours: no visitor waits for this read, so it may take longer than the strict page's one second. */
const SHARED_READ_BUDGET_MS = 5_000;
const KEPT_BOARD_SECONDS = 30;

type SharedBoard = Readonly<{ home: AppHome | null; readAtMs: number }>;
let lastRead: SharedBoard | null = null;
/** This instance's last good board: the region's copy takes a new one only every 30 seconds. */
let newest: SharedBoard | null = null;

/** The region's last good board. A call without a new one leaves it as it is. */
const keptBoard = unstable_cache(async () => {
  if (!lastRead) throw new Error("This instance has read no Home board.");
  return lastRead;
}, ["shared-home-board"], { revalidate: KEPT_BOARD_SECONDS });

/**
 * The board a shared copy of Home shows, and when it was read. A failed read answers with the newest good board, this
 * instance's or the region's. With none (the first visit after a deploy during an outage) the board is empty and the
 * visitor's browser reads it, as on the strict page: never an error page.
 */
export async function readSharedHomeBoard(nowMs: number): Promise<SharedBoard> {
  const home = await readSharedAppHome();
  // Another layout's read may change `lastRead` while this one waits below.
  const read = { home, readAtMs: nowMs };
  lastRead = home && read;
  if (home) {
    if (nowMs >= (newest?.readAtMs ?? 0)) newest = read;
    // The region takes this board when its own is old enough.
    await keptBoard().catch(() => null);
    return read;
  }
  const kept = await keptBoard().catch(() => null);
  // An older build may have kept it.
  const checked = parseSocialResponse(appHomeSchema, kept?.home);
  const region = kept && checked ? { home: checked.data, readAtMs: kept.readAtMs } : null;
  if (!newest || (region && region.readAtMs > newest.readAtMs)) return region ?? read;
  return newest;
}

/**
 * Launches for the shared copy of `/` and `/feed` (docs/security/page-cache.md):
 * the list a visitor with no Home cookie opens on, read with no visitor. Null
 * when the read failed, was late or answered nothing.
 */
export async function readSharedAppHome(): Promise<AppHome | null> {
  return readAppHomeFromBackend(LAUNCHES_WINDOW, AbortSignal.timeout(SHARED_READ_BUDGET_MS), sharedPageRead).catch(() => null);
}
