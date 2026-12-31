import { background } from "../background.ts";
import type { ApiMarket, ApiPayoutLimits, ParchmentApi } from "./api.ts";
import { MARKETS, type Category, type Market } from "./contracts.ts";

/** Parchment's markets as facts. All money is in atoms of USDC and all prices have 18 decimals. */

export type MarketStatus = "open" | "close_only" | "closed" | "paused";
export type WinLimit = Readonly<{ most: bigint; steps: readonly Readonly<{ leverage: number; times: number }>[] }>;
export type MarketFacts = Readonly<{
  market: Market; name: string; category: Category; priceWad: bigint | null; priceAtMs: number | null;
  /** After this moment the price is old, and the change since yesterday is nobody's. Null when it is old already. */
  priceGoodUntilMs: number | null;
  change24hBps: number | null; volume24h: bigint | null; openInterest: bigint; longOpenInterest: bigint; longsCount: number | null; shortsCount: number | null; countedAtMs: number | null;
  /** The most that one win pays, by the leverage it was opened with. Null while Parchment sets none or doesn't say. */
  winLimit: WinLimit | null;
  minLeverage: number; maxLeverage: number; minMargin: bigint; minSize: bigint; closeFeePpm: bigint; winFeeBps: bigint;
  status: MarketStatus; closesAtMs: number | null;
  /** The largest new position, before a person's own limits and before the limit of its win, which needs the leverage. */
  mostNew: Readonly<{ long: bigint; short: bigint }>;
}>;

const BPS = 10_000n;
const STATS_MS = 30_000;
const LIMITS_MS = 10_000;
/** Older ones are nobody's. */
const EXTRAS_MOST_MS = 5 * 60_000;
/** The very first prices wait this long for them, and later ones don't wait. */
const EXTRAS_WAIT_MS = 300;
export const above0 = (value: bigint) => (value > 0n ? value : 0n);
export const lower = (a: bigint, b: bigint) => (a < b ? a : b);

export const venueMarket = (id: string) => MARKETS.find(({ objectId }) => objectId === id);

/** Parchment says how old a price may be when it fills. Past that, no price is shown as today's. */
export function freshPrice({ price }: ApiMarket, now: number): Readonly<{ priceWad: bigint; priceAtMs: number }> | null {
  const { priceWad, timestampMs, maxAgeMs, status } = price;
  return priceWad !== null && priceWad > 0n && timestampMs !== null && status === "live" && now - timestampMs <= maxAgeMs ? { priceWad, priceAtMs: timestampMs } : null;
}

export function statusOf(market: ApiMarket): MarketStatus {
  if (market.oracleKilled || market.closesPaused || (market.status !== 1 && market.status !== 2)) return "paused";
  if (market.sessionState !== null && market.sessionState !== "open") return "closed";
  return market.status === 1 && market.enabled && !market.delisted && !market.opensPaused && !market.paramsStale ? "open" : "close_only";
}

/** One position, and one transaction, can't be larger. */
export const mostAtOnce = ({ maxPositionNotional, maxTxNotional }: ApiMarket["risk"]) => lower(maxPositionNotional, maxTxNotional);
/** What one side of a market can still take. */
export function roomOf(market: ApiMarket, isLong: boolean): bigint {
  const [size, winning] = isLong ? [market.maxLongOi - market.longOi, market.maxLongExposure - market.longLockedExposure] : [market.maxShortOi - market.shortOi, market.maxShortExposure - market.shortLockedExposure];
  return above0(lower(size, winning));
}

function winLimitOf(limits: ApiPayoutLimits | null): WinLimit | null {
  if (!limits?.enabled) return null;
  const { leverages, multiplesBps, poolShareBps } = limits.params;
  if (leverages.length !== multiplesBps.length) return null;
  return { most: limits.poolCash * poolShareBps / BPS, steps: leverages.map((leverage, step) => ({ leverage: Number(leverage), times: Number(multiplesBps[step]) / Number(BPS) })) };
}

/** Reads every market that the app knows. The day's numbers and the limits are read beside the prices: without them those facts are null. */
export function createMarketFacts(api: Pick<ParchmentApi, "markets" | "stats" | "payoutLimits">, now: () => number): () => Promise<readonly MarketFacts[]> {
  const stats = background({ label: "app_perps.parchment_stats", everyMs: STATS_MS, mostMs: EXTRAS_MOST_MS, now }, () => api.stats());
  const limits = background({ label: "app_perps.parchment_limits", everyMs: LIMITS_MS, mostMs: EXTRAS_MOST_MS, now }, () => api.payoutLimits());
  let waited = false;
  return async () => {
    const waitMs = waited ? 0 : EXTRAS_WAIT_MS;
    waited = true;
    const [live] = await Promise.all([api.markets(), ...(waitMs > 0 ? [stats.first(waitMs), limits.first(waitMs)] : [])]);
    return factsOf(live, stats.latest() ?? [], limits.latest(), now);
  };
}

function factsOf(live: readonly ApiMarket[], stats: Awaited<ReturnType<ParchmentApi["stats"]>>, limits: ApiPayoutLimits | null, now: () => number): MarketFacts[] {
  const winLimit = winLimitOf(limits);
  return live.flatMap((market) => {
    const known = venueMarket(market.marketId);
    if (!known) return [];
    const price = freshPrice(market, now());
    const day = stats.find(({ marketId }) => marketId === market.marketId);
    const holders = (isLong: boolean) => (limits?.enabled ? limits.sides.find((side) => side.marketId === market.marketId && side.isLong === isLong)?.positions ?? 0 : null);
    return [{
      market: known, name: known.name, category: known.category, priceWad: market.price.priceWad, priceAtMs: market.price.timestampMs, priceGoodUntilMs: price && price.priceAtMs + market.price.maxAgeMs,
      change24hBps: price && day?.price24hAgoWad ? Number((price.priceWad - day.price24hAgoWad) * BPS / day.price24hAgoWad) : null, volume24h: day?.volume24h ?? null,
      openInterest: market.longOi + market.shortOi, longOpenInterest: market.longOi, longsCount: holders(true), shortsCount: holders(false), countedAtMs: limits?.enabled ? limits.readAtMs : null, winLimit,
      minLeverage: Number(market.risk.minLeverage), maxLeverage: Number(market.risk.maxLeverage), minMargin: market.risk.minMargin, minSize: market.risk.minNotional,
      closeFeePpm: market.impact.closeFeePpm, winFeeBps: market.winFeeBps, status: statusOf(market), closesAtMs: market.sessionEndsAtMs,
      mostNew: { long: lower(mostAtOnce(market.risk), roomOf(market, true)), short: lower(mostAtOnce(market.risk), roomOf(market, false)) },
    }];
  });
}
