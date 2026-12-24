import "server-only";

import { unstable_cache } from "next/cache";
import { after } from "next/server";
import { errorLabel, recordMetric } from "@blast/core/lib/metrics.ts";
import { buildCoinCatalog, CoinCatalogInvalid, coinCatalogIsPartial, installCoinCatalog, installedCoinCatalog, LISTED_COINS_PATH, withoutWrongCoins, withSitePictures, type ListedCoinRow, type ListedCoinsResponse } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { boundedPageText, readPrivateBackendPage, sharedPageRead } from "./backend-api/private-page-read.ts";
import { webConfig } from "./server-config.ts";

const READ_TIMEOUT_MS = 2_000;
const LIST_MAX_BYTES = 1_000_000;
const REFRESH_MS = 60_000;

/** When this instance last had a good list from the API. */
let readAt = 0;
/** The API's last answer, if it was refused or lacks coins that were wrong. */
let refused: unknown;

async function readFromApi(): Promise<readonly ListedCoinRow[]> {
  const response = await readPrivateBackendPage(LISTED_COINS_PATH, sharedPageRead, AbortSignal.timeout(READ_TIMEOUT_MS));
  const answer = JSON.parse(await boundedPageText(response, LIST_MAX_BYTES, "The coin list is unavailable.")) as Partial<ListedCoinsResponse> | null;
  // A list that is refused here never replaces a good one, on this instance or in the region's copy.
  refused = answer?.coins;
  const rows = withSitePictures(buildCoinCatalog(answer?.coins).rows);
  if (answer?.partial) throw new CoinCatalogInvalid("the API left out wrong coins");
  refused = undefined;
  readAt = Date.now();
  return rows;
}

/** For an instance with no list, in a region with no copy: one wrong coin must not take every other coin off the site. */
async function refusedListWithoutWrongCoins(): Promise<readonly ListedCoinRow[]> {
  const { rows, wrong } = withoutWrongCoins(refused);
  recordMetric("web.listed_coins.coins_left_out", { count: wrong.length, reason: wrong.join("; ").slice(0, 500) || "the API left them out" });
  return withSitePictures(rows);
}

/** The region's last good list, for an instance that starts while the API is down. An instance with a whole list writes that one. */
const regionCopy = unstable_cache(async () => (coinCatalogIsPartial() ? null : installedCoinCatalog()?.rows) ?? readFromApi(), ["listed-coins"], { revalidate: REFRESH_MS / 1_000 });

/** Installs what `read` answers. A failure leaves the list this instance has: pages that need none still open. */
async function install(read: () => Promise<readonly ListedCoinRow[]>, partial = false): Promise<void> {
  try {
    installCoinCatalog(await read(), { fromCopy: true, partial });
  } catch (error) {
    recordMetric("web.listed_coins.failed", { error: errorLabel(error), held: installedCoinCatalog() !== null, ...(error instanceof CoinCatalogInvalid && { reason: error.reason }) });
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
  if (!installedCoinCatalog()) {
    await install(regionCopy);
    if (!installedCoinCatalog() && refused) await install(refusedListWithoutWrongCoins, true);
    return;
  }
  if (Date.now() - refreshedAt < REFRESH_MS) return;
  refreshedAt = Date.now();
  after(async () => {
    // Not again right after the start. Half the time, as the read of a minute ago ended a little less than a minute ago.
    if (Date.now() - readAt >= REFRESH_MS / 2) await install(readFromApi);
    await regionCopy().catch(() => {});
  });
}
