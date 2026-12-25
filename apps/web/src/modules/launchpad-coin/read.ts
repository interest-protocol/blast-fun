import { cache } from "react";
import { parseCoinPageKey, type CoinPageKey } from "@blast/core/modules/launchpad-coin/page-key.ts";
import { indexedPoolCoin } from "@blast/core/modules/social/coins/coin-catalog.ts";
import {
  readCoinObjectPageFromBackend,
  readCoinTypePageFromBackend,
  readSharedCoinObjectPage,
  readSharedCoinTypePage,
} from "#web/lib/backend-api/coin-page.ts";
import { keepListedCoins } from "#web/lib/listed-coins.server.ts";
import { withinMarketTimeout } from "#web/modules/launchpad-coin/initial-market.ts";

// Metadata and the page share one backend read for the request.
const readObject = cache(readCoinObjectPageFromBackend);
const readType = cache(readCoinTypePageFromBackend);

// How long a tracked coin's page waits for its marks. A late one still comes with the coin's market, where Home lists the coin.
const MARK_BUDGET_MS = 150;

/** The check and the quantum mark an operator gave a tracked coin, read here so the header is complete at first paint. */
export async function readListedMarks(coinType: string): Promise<Readonly<{ postQuantum?: string; verifiedTeam?: true }>> {
  const identity = await withinMarketTimeout(readType(coinType), MARK_BUDGET_MS).catch(() => null);
  return identity && identity.kind !== "not-found" ? { postQuantum: identity.postQuantum, verifiedTeam: identity.verifiedTeam } : {};
}

export function parseCoinRouteKey(value: string): CoinPageKey | null {
  // Next can pass percent-encoded params to the page and decoded params to metadata.
  try {
    return parseCoinPageKey(decodeURIComponent(value));
  } catch (error) {
    if (error instanceof URIError) return null;
    throw error;
  }
}

export function readCoinRoute(key: CoinPageKey) {
  return routeRead(key, readObject, readType);
}

/** The route's read for a shared copy (the unfurl image): no visitor's headers reach the backend. */
export function readSharedCoinRoute(key: CoinPageKey) {
  return routeRead(key, readSharedCoinObjectPage, readSharedCoinTypePage);
}

async function routeRead(
  key: CoinPageKey,
  object: typeof readCoinObjectPageFromBackend,
  type: typeof readCoinTypePageFromBackend,
) {
  if (key.kind === "launch-id") return object(key.launchId);
  // The page's title is read beside the root layout, not after it: on a server without a list it may be the first to ask.
  await keepListedCoins();
  const poolCoin = indexedPoolCoin(key.coinType);
  if (poolCoin) {
    const { coinType, name, symbol, logoUrl } = poolCoin;
    return { kind: "generic", coinType, name, symbol, iconUrl: logoUrl } as const;
  }
  return type(key.coinType);
}
