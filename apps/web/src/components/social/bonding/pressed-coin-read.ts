import type { QueryClient } from "@tanstack/react-query";

import { isPresaleId } from "@blast/core/modules/presale/presale-id.ts";
import { coinKey } from "#web/components/launchpad/market-stream-hub.ts";
import { coinPageAnswer } from "#web/components/social/coin-home/home-client.ts";

/** The page's own read of its coin, begun with the press: its figures are here, or on their way, when the page asks. */
export function readPressedCoin(client: QueryClient, pathname: string, coin: Readonly<{ address?: string | null; presaleId?: string | null }> | undefined) {
  const coinType = coinKey(coin?.address);
  const presaleId = pathname.startsWith("/presale/") ? pathname.slice("/presale/".length) : coin?.presaleId;
  if (presaleId ? isPresaleId(presaleId) : coinType) void coinPageAnswer(client, { coinType, presaleId });
}
