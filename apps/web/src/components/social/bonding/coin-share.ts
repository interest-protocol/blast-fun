import { exactAtoms, exactDecimal, exactText, multiplyExact, numShortExact, type Exact } from "@blast/core/lib/exact-amount.ts";
import { fdvInQuote } from "@blast/core/modules/social/prices/valuation.ts";
import type { CoinPage, CurveRead } from "@blast/core/modules/launchpad-coin/contracts.ts";
import type { MarketEconomics } from "@blast/core/modules/launchpad-contract/v1.ts";
import { launchMarketCaps } from "@blast/core/modules/social/launch/model.ts";
import { readableUsd } from "#web/lib/market-format.ts";
import { coinIdentity, pageLifecycle, sectionData } from "#web/components/launchpad/coin/coin-view.ts";
import { launchLink } from "#web/lib/coin-link.ts";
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
  /** The curve it launched on, for the market caps at its first trade and as its curve fills; null without one. */
  curve: CurveRead | null;
  economics: MarketEconomics | null | undefined;
  /** The latest price the page shows, in quote atoms per token atom; null when it shows none. */
  price: string | null | undefined;
  /** The headline still waits for that price. */
  capPending?: boolean;
  /** It keeps an old one meanwhile (`CoinShareModel`). */
  capLate?: boolean;
  /** The checkpoint of the viewer's own latest trade. */
  ownTrade?: number | null;
  /** USD per whole quote coin, when the quote has a rate. */
  rate: string | null | undefined;
  description: string | null | undefined;
  /** The name its link goes by (`useBoughtName`). */
  boughtName: string | null;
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
  /** The coin's one link (`coinLink`), on the card and in its code. */
  url: string;
}>;

/** `price`: already written for display, for a card that cannot lead with a market cap. */
export function poolCoinShareModel(coin: PoolCoinShare, capUsd: string | null, price: string | null): CoinShareModel {
  const { coinType, symbol, name, iconUrl, quoteSymbol, graduated, note, url } = coin;
  return {
    coinType, symbol, name, iconUrl,
    quote: pairedWith(quoteSymbol),
    stage: graduated ? "graduated" : "trading",
    cap: capUsd && readableUsd(capUsd),
    price,
    start: null, end: null, progress: null, sellBurnBps: null,
    note: shortNote(note),
    url,
  };
}

/** The card's facts from the page's own reads: no request of its own. */
export function coinShareModel(input: CoinShareInput): CoinShareModel | null {
  const { page, coinType, curve, quoteSymbol, quoteDecimals, economics } = input;
  if (!coinType || !page.confirmed) return null;
  const rate = exactDecimal(input.rate) ?? null;
  const caps = curve?.economics ? launchMarketCaps(curve.economics, Number(curve.launch.economics.inputs.memeDecimals)) : null;
  // The coins in circulation, as the page headline counts them.
  const now = fdvInQuote(input.price ?? null, economics?.supply, economics?.inputs.quoteDecimals);
  const atoms = (value: bigint | undefined) => value === undefined || quoteDecimals === null ? null : exactAtoms(value, quoteDecimals);
  return {
    coinType,
    iconUrl: input.iconUrl,
    symbol: input.symbol,
    name: input.name,
    quote: pairedWith(quoteSymbol),
    stage: stage(input.lifecycle, caps !== null),
    cap: capText(now, rate, quoteSymbol),
    capPending: input.capPending,
    capLate: input.capLate,
    ownTrade: input.ownTrade,
    start: capText(atoms(caps?.opening), rate, quoteSymbol),
    end: capText(atoms(caps?.terminal), rate, quoteSymbol),
    progress: input.progress,
    sellBurnBps: curveSellBurnBps(page, input.lifecycle),
    note: shortNote(input.description),
    url: launchLink(input.boughtName, page.launchId, coinType),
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
    curve, economics, price: economics?.price, rate, description: null, boughtName: null,
  });
}
