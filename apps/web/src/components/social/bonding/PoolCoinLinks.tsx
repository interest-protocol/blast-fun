"use client";

import type { ReactNode } from "react";
import { CoinProjectLinks } from "#web/components/blast-ui/blocks/coin/CoinMetadataRow.tsx";
import type { CoinShareModel } from "#web/components/blast-ui/blocks/coin/coin-share-card.ts";
import { poolPrices } from "#web/components/charts/candle-data.ts";
import { useChartPrice } from "#web/components/launchpad/chart/chart-live-price.ts";
import { useMarketCapRate } from "#web/components/launchpad/chart/chart-market-cap.ts";
import { useCoinPriceCurrency } from "#web/components/launchpad/chart/CoinPriceCurrency.tsx";
import { poolCoinShareModel, type PoolCoinShare } from "./coin-share.ts";

type PoolUnits = Readonly<{ memeDecimals: number; quoteDecimals: number }>;

/** The header's own market cap on a card, or its price where no supply is tracked. */
function usePoolCoinShare(coin: PoolCoinShare, units: PoolUnits | null, poolKey: string | null): CoinShareModel {
  const close = useChartPrice(poolKey)?.price;
  const capRate = useMarketCapRate();
  const priceRate = useCoinPriceCurrency()?.rate;
  function inDollars(rate: string | null | undefined): string | null {
    if (!units || !rate || close == null) return null;
    return poolPrices(units.memeDecimals, units.quoteDecimals, rate).price(close);
  }
  return poolCoinShareModel(coin, inDollars(capRate), capRate === undefined ? inDollars(priceRate) : null);
}

/**
 * The link row of a coin that trades in a pool with no Blast curve behind it, listed or graduated from a
 * presale: the share card first, as on a launched coin, from the figures the page already reads.
 */
export function PoolCoinLinks({ coin, units, poolKey, links = [], follow, children }: Readonly<{
  coin: PoolCoinShare; units: PoolUnits | null; poolKey: string | null;
  links?: Parameters<typeof CoinProjectLinks>[0]["links"]; follow: ReactNode; children?: ReactNode;
}>) {
  const share = usePoolCoinShare(coin, units, poolKey);
  // While the quote's rate is read, the card would freeze without its market cap.
  const reading = useCoinPriceCurrency()?.reading === true;
  return <CoinProjectLinks links={links} share={reading ? null : share} sharePending={reading} follow={follow}>{children}</CoinProjectLinks>;
}
