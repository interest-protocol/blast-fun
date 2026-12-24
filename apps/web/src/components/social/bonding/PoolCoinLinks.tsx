"use client";

import { use, type ReactNode } from "react";

import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import { coinLink } from "#web/lib/coin-link.ts";
import { CoinLink } from "#web/components/blast-ui/blocks/coin/coin-link-context.ts";
import { CoinProjectLinks } from "#web/components/blast-ui/blocks/coin/CoinMetadataRow.tsx";
import type { CoinShareModel } from "#web/components/blast-ui/blocks/coin/coin-share-card.ts";
import { poolPrices } from "#web/components/charts/candle-data.ts";
import type { ChartPriceRead } from "#web/components/launchpad/chart/chart-live-price.ts";
import { useMarketCapRate } from "#web/components/launchpad/chart/chart-market-cap.ts";
import { useCoinPriceCurrency } from "#web/components/launchpad/chart/CoinPriceCurrency.tsx";
import { poolCoinShareModel, type PoolCoinShare } from "./coin-share.ts";

type PoolUnits = Readonly<{ memeDecimals: number; quoteDecimals: number }>;
type PoolCoin = Omit<PoolCoinShare, "url">;

/** The header's own market cap on a card, or its price where no supply is tracked. The card waits for it while the header does. */
function usePoolCoinShare(coin: PoolCoin, units: PoolUnits | null, read: ChartPriceRead | null, priced: boolean): CoinShareModel {
  const close = read?.price;
  const url = use(CoinLink) ?? coinLink(null, coinPagePath(coin.coinType));
  const capRate = useMarketCapRate();
  const priceRate = useCoinPriceCurrency()?.rate;
  function inDollars(rate: string | null | undefined): string | null {
    if (!units || !rate || close == null) return null;
    return poolPrices(units.memeDecimals, units.quoteDecimals, rate).price(close);
  }
  return { ...poolCoinShareModel({ ...coin, url }, inDollars(capRate), capRate === undefined ? inDollars(priceRate) : null), capPending: priced && read === null };
}

/**
 * The link row of a coin that trades in a pool with no Blast curve behind it, listed or graduated from a
 * presale: the share card first, as on a launched coin, from the figures the page already reads.
 */
export function PoolCoinLinks({ coin, units, read, priced, links = [], follow, children }: Readonly<{
  coin: PoolCoin; units: PoolUnits | null;
  /** The very price read the header shows, and whether a chart can bring one. */
  read: ChartPriceRead | null; priced: boolean;
  links?: Parameters<typeof CoinProjectLinks>[0]["links"]; follow: ReactNode; children?: ReactNode;
}>) {
  const share = usePoolCoinShare(coin, units, read, priced);
  // While the quote's rate is read, the card would freeze without its market cap.
  const reading = useCoinPriceCurrency()?.reading === true;
  return <CoinProjectLinks links={links} share={reading ? null : share} sharePending={reading} follow={follow}>{children}</CoinProjectLinks>;
}
