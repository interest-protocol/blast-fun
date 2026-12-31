"use client";

import { CoinFollowIcon } from "#web/components/blast-ui/blocks/coin/CoinMetadataRow.tsx";
import { isTestQuoteType } from "#web/lib/test-launches.ts";
import type { SocialPresaleSummary } from "@blast/core/web/contracts/presales.ts";

import type { RowFollowProps } from "#web/components/blast-ui/blocks/home/RowFollow.tsx";

import { useWatchlistSnapshot, useWatchStar } from "./Watchlist";

/**
 * Saves the coin to Following on Home. A coin that began as a presale (`sale`) is saved under its presale.
 * The server keeps coins launched on a test quote out of every saved list, so those get an icon only to unfollow one saved before.
 */
export function FollowCoin({ coinType, symbol, quoteType, sale }: Readonly<{ coinType: string; symbol: string; quoteType: string | null; sale?: SocialPresaleSummary }>) {
  const test = isTestQuoteType(quoteType);
  const { on, retry, waiting, pending, toggle } = useWatchStar(sale ?? { presale_id: coinType, name: symbol }, test);
  if (test && !on) return null;
  return <CoinFollowIcon symbol={symbol} following={on} retry={retry} waiting={waiting || pending} onToggle={toggle} />;
}

/** The same button on a coin's row in Home's lists. A coin from a presale goes under its presale, unless it was saved from its coin page. */
export function FollowRowCoin({ coin: { address, key, symbol }, className }: RowFollowProps) {
  const { ids } = useWatchlistSnapshot();
  const { on, retry, waiting, pending, toggle } = useWatchStar({ presale_id: address && ids.has(address) ? address : key, name: symbol });
  return <CoinFollowIcon row className={className} symbol={symbol} following={on} retry={retry} waiting={waiting || pending} onToggle={toggle} />;
}
