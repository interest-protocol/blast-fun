import type { QueryClient } from "@tanstack/react-query";

import { isPresaleId } from "@blast/core/modules/presale/presale-id.ts";
import { indexedPoolCoin } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { coinKey } from "#web/components/launchpad/market-stream-hub.ts";
import { coinPageAnswer } from "#web/components/social/coin-home/home-client.ts";

const noCandles = () => undefined;

/** The coin a coin page's path names, for a link that knows no more. Unlike decodeURIComponent, this never throws, so a strange link still opens. */
const pathCoin = (pathname: string) => pathname.startsWith("/coin/") ? new URLSearchParams(`coin=${pathname.slice("/coin/".length)}`).get("coin") : null;

/** The page's own reads of its coin, begun with the press: its figures and candles are here, or on their way, when the page asks. */
export function readPressedCoin(client: QueryClient, pathname: string, coin?: Readonly<{ address?: string | null; presaleId?: string | null }>) {
  const coinType = coinKey(coin?.address ?? pathCoin(pathname));
  const presaleId = pathname.startsWith("/presale/") ? pathname.slice("/presale/".length) : coin?.presaleId;
  if (!(presaleId ? isPresaleId(presaleId) : coinType)) return;
  const row = coinPageAnswer(client, { coinType, presaleId });
  // A curve coin's candles come with its page.
  if (!coinType || (!presaleId && !indexedPoolCoin(coinType))) return;
  // The chart's code is loaded ahead of the press, or with it; the lists do not carry it.
  void import("./pressed-coin-candles.ts").then(({ readPressedCandles }) => readPressedCandles(client, coinType, presaleId ? { presaleId, row } : null)).catch(noCandles);
}
