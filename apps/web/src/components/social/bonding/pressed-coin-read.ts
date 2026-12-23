import type { QueryClient } from "@tanstack/react-query";

import { coinKey } from "#web/components/launchpad/market-stream-hub.ts";
import { coinsByIdsQuery } from "#web/components/social/coin-home/home-client.ts";

/** The page's own read of its coin (`useHomeCoin`), begun with the press: its figures are here, or on their way, when the page asks. */
export function readPressedCoin(client: QueryClient, address: string | null | undefined) {
  const coinType = coinKey(address);
  if (coinType) void client.prefetchQuery(coinsByIdsQuery([coinType], "24h", undefined, "row"));
}
