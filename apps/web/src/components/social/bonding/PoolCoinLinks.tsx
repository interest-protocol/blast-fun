"use client";

import { use, type ReactNode } from "react";

import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import { coinLink } from "#web/lib/coin-link.ts";
import { CoinLink } from "#web/components/blast-ui/blocks/coin/coin-link-context.ts";
import { CoinProjectLinks } from "#web/components/blast-ui/blocks/coin/CoinMetadataRow.tsx";
import type { CoinShareModel } from "#web/components/blast-ui/blocks/coin/coin-share-card.ts";
import { poolPrices } from "#web/components/charts/candle-data.ts";
import type { ChartPriceRead } from "#web/components/launchpad/chart/chart-live-price.ts";
import { useMarketCapLeads, useMarketCapRate } from "#web/components/launchpad/chart/chart-market-cap.ts";
import { useCoinPriceCurrency } from "#web/components/launchpad/chart/CoinPriceCurrency.tsx";
import { readablePrice, readableUsdPrice } from "#web/lib/market-format.ts";
import { poolCoinShareModel, type PoolCoinShare } from "./coin-share.ts";

type PoolUnits = Readonly<{ memeDecimals: number; quoteDecimals: number }>;
type PoolCoin = Omit<PoolCoinShare, "url">;

/**
 * The header's own lead on a card: its market cap; its price where no supply is tracked, or in the pool's coin
 * where that has no rate. The card waits for it while the header does.
 */
function usePoolCoinShare(coin: PoolCoin, units: PoolUnits | null, read: ChartPriceRead | null): CoinShareModel {
  const close = read?.price;
  const url = use(CoinLink) ?? coinLink(null, coinPagePath(coin.coinType));
  const capRate = useMarketCapRate();
  const capLeads = useMarketCapLeads() === true;
  const currency = useCoinPriceCurrency();
  const priceRate = currency?.rate ?? null;
  // A card is a picture that stays: it waits for a live price, not one kept from before the tab was away.
  const late = currency?.late === true || (read?.price != null && read.retained === true);
  function priceAt(rate: string | null): string | null {
    return units && close != null ? poolPrices(units.memeDecimals, units.quoteDecimals, rate).price(close) : null;
  }
  function priceText(): string | null {
    const price = priceAt(priceRate);
    if (price === null) return null;
    return priceRate ? readableUsdPrice(price) : `${readablePrice(price)}\u00a0${coin.quoteSymbol}`;
  }
  return {
    ...poolCoinShareModel({ ...coin, url }, capRate ? priceAt(capRate) : null, capLeads ? null : priceText()),
    // A listed coin's supply can land after its price.
    capLate: late,
    capPending: read === null || late || (capLeads && !capRate),
  };
}

/**
 * The link row of a coin that trades in a pool with no Blast curve behind it, listed or graduated from a
 * presale: the share card first, as on a launched coin, from the figures the page already reads.
 */
export function PoolCoinLinks({ coin, units, read, reading = false, shareMenu = null, links = [], follow, children }: Readonly<{
  coin: PoolCoin; units: PoolUnits | null;
  /** The very price read the header shows. */
  read: ChartPriceRead | null;
  /** The read that names the pool is still out: Share holds its place. */
  reading?: boolean;
  /** Share for a pool no chart follows, whose card could never fill its market cap. */
  shareMenu?: ReactNode;
  links?: Parameters<typeof CoinProjectLinks>[0]["links"]; follow: ReactNode; children?: ReactNode;
}>) {
  const share = usePoolCoinShare(coin, units, read);
  // While the quote's rate is read, the card would freeze without its market cap.
  const rateReading = useCoinPriceCurrency()?.reading === true;
  const pending = !shareMenu && (reading || rateReading);
  return <CoinProjectLinks links={links} share={shareMenu || pending ? null : share} sharePending={pending} follow={<>{shareMenu}{follow}</>}>{children}</CoinProjectLinks>;
}
