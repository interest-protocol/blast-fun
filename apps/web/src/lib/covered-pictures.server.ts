import "server-only";

import { unstable_cache } from "next/cache";
import { after } from "next/server";
import { errorLabel, recordMetric } from "@blast/core/lib/metrics.ts";
import { coverPictures, COVERED_PICTURES_PATH, type CoveredPicturesResponse } from "@blast/core/modules/social/coins/covered-pictures.ts";
import { boundedPageText, readPrivateBackendPage, sharedPageRead } from "./backend-api/private-page-read.ts";
import { webConfig } from "./server-config.ts";

const READ_TIMEOUT_MS = 1_000;
const LIST_MAX_BYTES = 200_000;
const REFRESH_MS = 60_000;

async function readFromApi(): Promise<CoveredPicturesResponse> {
  const response = await readPrivateBackendPage(COVERED_PICTURES_PATH, sharedPageRead, AbortSignal.timeout(READ_TIMEOUT_MS));
  const answer = JSON.parse(await boundedPageText(response, LIST_MAX_BYTES, "The covered pictures are unavailable.")) as Partial<CoveredPicturesResponse> | null;
  if (!Array.isArray(answer?.pictures)) throw new TypeError("The covered pictures have no list.");
  return { pictures: answer.pictures };
}

/** One read a minute for a whole region. */
const regionCopy = unstable_cache(readFromApi, ["covered-pictures"], { revalidate: REFRESH_MS / 1_000 });

let held: CoveredPicturesResponse | null = null;
let refreshedAt = 0;

async function refresh(): Promise<void> {
  try {
    coverPictures(held = await regionCopy());
  } catch (error) {
    recordMetric("web.covered_pictures.failed", { error: errorLabel(error), held: held !== null });
  }
}

/** For the root layout, which writes the list into the page. A visitor waits only while this instance has none, once a minute at most. */
export async function coveredPicturesNow(): Promise<CoveredPicturesResponse | null> {
  if (webConfig().building) return null;
  if (Date.now() - refreshedAt >= REFRESH_MS) {
    refreshedAt = Date.now();
    if (held) after(refresh);
    else await refresh();
  }
  return held;
}
