import "server-only";

import { after } from "next/server";
import { errorLabel, recordMetric } from "@blast/core/lib/metrics.ts";
import { coveredListHeard, coverPictures, COVERED_PICTURES_PATH, type CoveredPicturesResponse } from "@blast/core/modules/social/coins/covered-pictures.ts";
import { boundedPageText, readPrivateBackendPage, sharedPageRead } from "./backend-api/private-page-read.ts";
import { webConfig } from "./server-config.ts";

const READ_TIMEOUT_MS = 1_000;
/** More than any list is (`coveredList`). */
const LIST_MAX_BYTES = 200_000;
const REFRESH_MS = 60_000;

let held: CoveredPicturesResponse | null = null;
let refreshedAt = 0;

async function refresh(): Promise<void> {
  refreshedAt = Date.now();
  try {
    const response = await readPrivateBackendPage(COVERED_PICTURES_PATH, sharedPageRead, AbortSignal.timeout(READ_TIMEOUT_MS));
    held = coverPictures(JSON.parse(await boundedPageText(response, LIST_MAX_BYTES, "The covered pictures are unavailable.")));
  } catch (error) {
    recordMetric("web.covered_pictures.failed", { error: errorLabel(error), held: held !== null });
  }
}

/** For `instrumentation.ts`, beside the coin list's own read: until a list is here every stored picture is blurred. It takes a second at most. */
export async function startCoveredPictures(): Promise<void> {
  if (!webConfig().building) await refresh();
}

/** For a picture drawn here and then shared (`share-image`): it waits for a list from the last minute, up to a second. */
export async function keepCoveredPictures(): Promise<void> {
  if (Date.now() - refreshedAt >= REFRESH_MS) await refresh();
}

/** For the root layout, which writes the list into the page. No page ever waits for it: without one, its stored pictures stay blurred while the browser asks (`blast-ui/covered-pictures.ts`). */
export function coveredPicturesNow(): CoveredPicturesResponse | null {
  if (!webConfig().building && Date.now() - refreshedAt >= REFRESH_MS) {
    refreshedAt = Date.now();
    after(refresh);
  }
  return coveredListHeard() ? held : null;
}
