import { exactAtoms, exactDecimal, exactText, multiplyExact, numShortExact, type Exact } from "@blast/core/lib/exact-amount.ts";
import { fdvInQuote, liveSupplyAtoms } from "@blast/core/modules/social/prices/valuation.ts";
import { coinPagePath, shortCoinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import type { CoinPage } from "@blast/core/modules/launchpad-coin/contracts.ts";
import type { MarketEconomics } from "@blast/core/modules/launchpad-contract/v1.ts";
import { readableUsd, readableUsdPrice } from "#web/lib/market-format.ts";
import { coinIdentity, pageLifecycle, sectionData } from "#web/components/launchpad/coin/coin-view.ts";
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
  /** The headline still waits for that price. */
  capPending?: boolean;
  /** The checkpoint of the viewer's own latest trade. */
  ownTrade?: number | null;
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

/** The pair as the card names it: SUI goes without saying. */
const pairedWith = (quoteSymbol: string) => quoteSymbol && quoteSymbol !== "SUI" ? quoteSymbol : null;

/** A coin that never had a Blast curve, or whose presale ended: the card's facts are the header's own figures. */
export type PoolCoinShare = Readonly<{
  coinType: string; symbol: string; name: string | null; iconUrl: string | null; quoteSymbol: string; graduated: boolean;
  note?: string | null;
  /** Where the card's link and code lead; the coin's own page unless it lives elsewhere, as a presale does. */
  url?: string;
}>;

export function poolCoinShareModel(coin: PoolCoinShare, capUsd: string | null, priceUsd: string | null): CoinShareModel {
  const { coinType, symbol, name, iconUrl, quoteSymbol, graduated, note, url } = coin;
  return {
    coinType, symbol, name, iconUrl,
    quote: pairedWith(quoteSymbol),
    stage: graduated ? "graduated" : "trading",
    cap: capUsd && readableUsd(capUsd),
    price: priceUsd && readableUsdPrice(priceUsd),
    start: null, end: null, progress: null, sellBurnBps: null,
    note: shortNote(note),
    url: url ?? new URL(coinPagePath(coinType), SITE_ORIGIN).href,
  };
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
    quote: pairedWith(quoteSymbol),
    stage: stage(input.lifecycle, input.opening !== null || input.terminal !== null),
    cap: capText(now, rate, quoteSymbol),
    capPending: input.capPending,
    ownTrade: input.ownTrade,
    start: capText(atoms(input.opening), rate, quoteSymbol),
    end: capText(atoms(input.terminal), rate, quoteSymbol),
    progress: input.progress,
    sellBurnBps: curveSellBurnBps(page, input.lifecycle),
    note: shortNote(input.description),
    url: new URL(shortCoinPagePath(page.launchId) ?? coinPagePath(coinType), SITE_ORIGIN).href,
  };
}

/**
 * The card's facts from the coin page read alone, for a copy many viewers share (the link unfurl image). It reads
 * the page as `coinView` does before any live tick: the curve's economics and progress, or the venue pool's after
 * migration. With no chart open, a graduated coin is valued at the venue pool's latest indexed price.
 */
export function coinShareFromPage(
  page: CoinPage,
  coin: Readonly<{ symbol: string; name: string | null; iconUrl: string | null }>,
  rate: string | null,
): CoinShareModel | null {
  const identity = coinIdentity(page);
  const curve = sectionData(page.curve);
  const lifecycle = pageLifecycle(page);
  const economics = lifecycle === "migrated" || page.source.kind === "venue" ? sectionData(page.venue)?.economics : curve?.launch.economics;
  const quoteDecimals = economics?.inputs.quoteDecimals != null ? Number(economics.inputs.quoteDecimals) : identity.quoteDecimals;
  return coinShareModel({
    page, coinType: identity.coinType, ...coin, quoteSymbol: identity.quoteSymbol, quoteDecimals, lifecycle,
    progress: curve?.progressBps == null ? null : Math.min(100, Math.max(0, Number(curve.progressBps) / 100)),
    opening: curve?.economics?.openingValuation ?? null, terminal: curve?.economics?.curveTerminalValuation ?? null,
    economics, price: economics?.price, rate, description: null,
  });
}
