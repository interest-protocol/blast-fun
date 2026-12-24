/* Where the page's coin trades, in the one shape its chart, its limits and its form read, whatever trades it underneath. */
import { indexedPoolCoin, type PoolQuote } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { liveSupplyAtoms } from "@blast/core/modules/social/prices/valuation.ts";
import { graduationPrice, type Graduation } from "#web/components/charts/kline/key-levels.ts";
import type { MarketCapSupply } from "#web/components/launchpad/chart/chart-market-cap.ts";
import type { ChartPage } from "#web/components/launchpad/coin/coin-chart-options.ts";
import { raisedText } from "#web/components/launchpad/coin/coin-format.ts";
import { coinIdentity, sectionData } from "#web/components/launchpad/coin/coin-view.ts";
import type { TradeMarket } from "#web/components/launchpad/trade/trade-market.ts";

export type MarketView = Readonly<{
  coinType: string;
  /** Null for a pool with no price history. */
  poolKey: string | null;
  decimals: number;
  quote: PoolQuote;
  /** What the coin page hands its chart, for a Blast launch. */
  launch: ChartPage | null;
  /** SUI and the like. They trade in more places than ours, so no market cap, and no order that waits for one. */
  major: boolean;
  /** The coins in circulation as the launch's own read has them. */
  supply: MarketCapSupply | null;
  /** Only a curve still filling has one ahead. */
  graduation: Graduation | null;
}>;

/** Null for a coin in no pool Blast follows. */
export function marketView(coinType: string, market: TradeMarket): MarketView | null {
  if (market.kind === "untracked") return null;
  if (market.kind === "pool") {
    const { poolKey, decimals, quote } = market;
    return { coinType, poolKey, decimals, quote, launch: null, major: indexedPoolCoin(coinType)?.major === true, supply: null, graduation: null };
  }
  const { page, onCurve } = market;
  const { memeDecimals, quoteDecimals, quoteType, quoteSymbol } = coinIdentity(page);
  const launch = sectionData(page.curve)?.launch;
  if (memeDecimals === null || quoteDecimals === null || quoteType === null || !launch) return null;
  const { inputs } = launch.economics;
  const supply = liveSupplyAtoms(inputs);
  const filling = onCurve && launch.lifecycle !== "migration_ready";
  const price = filling ? graduationPrice(inputs) : null;
  const target = inputs.graduationTarget;
  return {
    coinType, poolKey: page.source.poolKey, decimals: memeDecimals, launch: page, major: false,
    quote: { coinType: quoteType, symbol: quoteSymbol, decimals: quoteDecimals },
    supply: supply === null ? null : { atoms: supply, decimals: memeDecimals },
    graduation: price === null ? null : { price, target: target == null ? null : raisedText(target, quoteDecimals, quoteSymbol) },
  };
}
