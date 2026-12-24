import "server-only";

import { unstable_cache } from "next/cache";
import { after } from "next/server";
import { errorLabel, recordMetric } from "@blast/core/lib/metrics.ts";
import { buildCoinCatalog, installCoinCatalog, installedCoinCatalog, LISTED_COINS_PATH, withSitePictures, type ListedCoinRow, type ListedCoinsResponse } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { boundedPageText, readPrivateBackendPage, sharedPageRead } from "./backend-api/private-page-read.ts";
import { webConfig } from "./server-config.ts";

const READ_TIMEOUT_MS = 2_000;
const LIST_MAX_BYTES = 1_000_000;
const REFRESH_MS = 60_000;

async function readFromApi(): Promise<readonly ListedCoinRow[]> {
  const response = await readPrivateBackendPage(LISTED_COINS_PATH, sharedPageRead, AbortSignal.timeout(READ_TIMEOUT_MS));
  const answer = JSON.parse(await boundedPageText(response, LIST_MAX_BYTES, "The coin list is unavailable.")) as Partial<ListedCoinsResponse> | null;
  // A list that is refused here never becomes the region's copy.
  return withSitePictures(buildCoinCatalog(answer?.coins).rows);
}

/** The region's last good list, for an instance that starts while the API is down. */
const regionCopy = unstable_cache(readFromApi, ["listed-coins"], { revalidate: REFRESH_MS / 1_000 });

/** Installs what `read` answers. A failure leaves the list this instance has: pages that need none still open. */
async function install(read: () => Promise<readonly ListedCoinRow[]>): Promise<void> {
  try {
    installCoinCatalog(await read(), { fromCopy: true });
  } catch (error) {
    recordMetric("web.listed_coins.failed", { error: errorLabel(error) });
  }
}

/**
 * For `instrumentation.ts`, before the first answer. One retry, as the API may just be changing over. A build reads
 * nothing, here and below: no page that is built ahead shows a coin, so an outage never fails a deploy.
 */
export async function startListedCoins(): Promise<void> {
  if (webConfig().building) return;
  await install(readFromApi);
  if (!installedCoinCatalog()) await install(readFromApi);
}

let refreshedAt = 0;

/** For the root layout, and for a route that draws coins without one. It makes a visitor wait only while there is no list. */
export async function keepListedCoins(): Promise<void> {
  if (webConfig().building) return;
  if (!installedCoinCatalog()) return install(regionCopy);
  if (Date.now() - refreshedAt < REFRESH_MS) return;
  refreshedAt = Date.now();
  after(async () => {
    await install(readFromApi);
    await regionCopy().catch(() => {});
  });
}
