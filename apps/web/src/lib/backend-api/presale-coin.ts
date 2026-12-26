import "server-only";

import { HOME_DEFAULT_WINDOW, HOME_MOBILE_MARKET_PARAM, socialHomeCoinsPath, type HomeCoin } from "@blast/core/modules/social/contracts/home.ts";
import { homeCoinsByIdsReadSchema } from "@blast/core/modules/social/contracts/home-read-schemas.ts";
import { boundedPageText, readPrivateBackendPage, sharedPageRead } from "./private-page-read.ts";

const MAX_BYTES = 256 * 1024;
const READ_TIMEOUT_MS = 5_000;

/** A presale's coin with its market cap and holders, for a picture many viewers share; null when Blast has no such coin. */
export async function readSharedPresaleCoin(presaleId: string, dependencies = sharedPageRead): Promise<HomeCoin | null> {
  const path = `${socialHomeCoinsPath([presaleId], HOME_DEFAULT_WINDOW, 1)}&${HOME_MOBILE_MARKET_PARAM}=1`;
  const response = await readPrivateBackendPage(path, dependencies, AbortSignal.timeout(READ_TIMEOUT_MS));
  const body = homeCoinsByIdsReadSchema.parse(JSON.parse(await boundedPageText(response, MAX_BYTES, "Coin read unavailable")));
  return body.coins.find((coin) => coin.presale_id === presaleId) ?? null;
}
