import "server-only";

import type { AppHome } from "@blast/core/modules/social/contracts/app-home.ts";
import { LAUNCHES_WINDOW } from "#web/components/social/app-home/app-home-model.ts";

import { readAppHomeFromBackend } from "./launches-read.ts";
import { sharedPageRead } from "./private-page-read.ts";

/** Ours: no visitor waits for this read, so it may take longer than the strict page's one second. */
const SHARED_READ_BUDGET_MS = 5_000;

/**
 * Launches for the shared copy of `/` and `/feed` (docs/security/page-cache.md):
 * the list a visitor with no Home cookie opens on, read with no visitor. Null
 * when the read failed, was late or answered nothing.
 */
export async function readSharedAppHome(): Promise<AppHome | null> {
  return readAppHomeFromBackend(LAUNCHES_WINDOW, AbortSignal.timeout(SHARED_READ_BUDGET_MS), sharedPageRead).catch(() => null);
}
