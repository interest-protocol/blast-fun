"use client";

import { CoinFollowIcon } from "#web/components/blast-ui/blocks/coin/CoinMetadataRow.tsx";
import { isTestQuoteType } from "#web/lib/test-launches.ts";
import type { SocialPresaleSummary } from "@blast/core/web/contracts/presales.ts";

import { useWatchStar } from "./Watchlist";

/**
 * Saves the coin to My coins on Home. A coin that began as a presale (`sale`) is saved under its presale.
 * The server keeps coins launched on a test quote out of every saved list, so those get no icon.
 */
export function FollowCoin({ coinType, symbol, quoteType, sale }: Readonly<{ coinType: string; symbol: string; quoteType: string | null; sale?: SocialPresaleSummary }>) {
  const { on, retry, waiting, pending, toggle } = useWatchStar(sale ?? { presale_id: coinType, name: symbol });
  if (isTestQuoteType(quoteType)) return null;
  return <CoinFollowIcon symbol={symbol} following={on} retry={retry} waiting={waiting || pending} onToggle={toggle} />;
}
