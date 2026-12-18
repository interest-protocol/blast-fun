import { exactAtoms, exactDecimal, exactText, multiplyExact, numShortExact, type Exact } from "@blast/core/lib/exact-amount.ts";
import { fdvInQuote, liveSupplyAtoms } from "@blast/core/modules/social/prices/valuation.ts";
import { coinPagePath, shortCoinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import type { CoinPage } from "@blast/core/modules/launchpad-coin/contracts.ts";
import type { MarketEconomics } from "@blast/core/modules/launchpad-contract/v1.ts";
import { readableUsd } from "#web/lib/market-format.ts";
import { SITE_ORIGIN } from "#web/lib/site.ts";
import { shortNote, type CoinShareModel } from "#web/components/blast-ui/blocks/coin/coin-share-card.ts";

/** What the coin page already holds that the card restates. */
export type CoinShareInput = Readonly<{
  page: CoinPage;
  coinType: string | null;
  symbol: string;
  name: string | null;
  iconUrl: string | null;
  quoteSymbol: string;
  quoteDecimals: number | null;
  lifecycle: string | null | undefined;
  progress: number | null;
  /** Valuations at the first trade and when the curve fills, in quote atoms (the SDK's launch economics). */
  opening: bigint | null;
  terminal: bigint | null;
  economics: MarketEconomics | null | undefined;
  /** The latest price the page shows, in quote atoms per token atom; null when it shows none. */
  price: string | null | undefined;
  /** USD per whole quote coin, when the quote has a rate. */
  rate: string | null | undefined;
  description: string | null | undefined;
}>;

/** The share of each curve sell that is burned, while the coin still trades on its curve. */
export function curveSellBurnBps(page: CoinPage, lifecycle: string | null | undefined): number | null {
  if (lifecycle === "migrated" || page.fresh.status !== "read") return null;
  const bps = Number(page.fresh.launch.sellBurnBps);
  return bps > 0 ? bps : null;
}

/** A valuation in dollars where the quote has a rate, else in the quote coin: "$48.2K", "12.4K ONE". */
function capText(value: Exact | null, rate: Exact | null, quoteSymbol: string): string | null {
  if (!value?.n) return null;
  return rate ? readableUsd(exactText(multiplyExact(value, rate))) : `${numShortExact(value)}\u00a0${quoteSymbol}`;
}

function stage(lifecycle: string | null | undefined, curve: boolean): CoinShareModel["stage"] {
  if (lifecycle === "migrated") return "graduated";
  if (lifecycle === "migration_ready") return "graduating";
  return curve ? "bonding" : "trading";
}

/** The card's facts from the page's own reads: no request of its own. */
export function coinShareModel(input: CoinShareInput): CoinShareModel | null {
  const { page, coinType, quoteSymbol, quoteDecimals, economics } = input;
  if (!coinType || !page.confirmed) return null;
  const rate = exactDecimal(input.rate) ?? null;
  const inputs = economics?.inputs;
  // The coins in circulation, as the page headline counts them: burns and coins at 0x0 are out.
  const now = fdvInQuote(input.price ?? null, liveSupplyAtoms(inputs), inputs?.quoteDecimals);
  const atoms = (value: bigint | null) => value === null || quoteDecimals === null ? null : exactAtoms(value, quoteDecimals);
  return {
    coinType,
    iconUrl: input.iconUrl,
    symbol: input.symbol,
    name: input.name,
    quote: quoteSymbol && quoteSymbol !== "SUI" ? quoteSymbol : null,
    stage: stage(input.lifecycle, input.opening !== null || input.terminal !== null),
    cap: capText(now, rate, quoteSymbol),
    start: capText(atoms(input.opening), rate, quoteSymbol),
    end: capText(atoms(input.terminal), rate, quoteSymbol),
    progress: input.progress,
    sellBurnBps: curveSellBurnBps(page, input.lifecycle),
    note: shortNote(input.description),
    url: new URL(shortCoinPagePath(page.launchId) ?? coinPagePath(coinType), SITE_ORIGIN).href,
  };
}
