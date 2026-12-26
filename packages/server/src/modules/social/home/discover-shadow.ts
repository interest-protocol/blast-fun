import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { encodeHomeRankSnapshot, type HomeRankSnapshot } from "@blast/core/modules/social/contracts/home-rank.ts";
import type { AsOf } from "@blast/core/modules/social/contracts/items.ts";
import { coinLabel } from "@blast/core/modules/social/contracts/financial-wire.ts";
import { HOME_DEFAULT_QUERY, type HomeCoinsPage } from "@blast/core/modules/social/contracts/home.ts";
import { addDecimal, totalsOf } from "./aggregate.ts";
import { readHomeDiscoverBase, selectHomeDiscoverPage, type HomeDiscoverBase, type HomeReadContext } from "./coins.ts";

// Home always counts the last 24 hours (HOME_DEFAULT_QUERY's window).
const query = { ...HOME_DEFAULT_QUERY, presales: true } as const;

export const encodeDiscoverShadow = encodeHomeRankSnapshot;

/** `trendingSeed`: Trending's first page from the same cut, which only Dev's publisher reads. */
export type HomeRankSource = Readonly<{ snapshot: HomeRankSnapshot; asOf: AsOf; trendingSeed?: HomeCoinsPage }>;

/** Read rank and Home's slowest committed pipeline time from the same replica snapshot. */
export async function readDiscoverRankSource(
  db: ReadableDatabase,
  context: Pick<HomeReadContext, "nowMs" | "hiddenKinds" | "terms" | "trackedPoolMarket" | "trackedPoolLaunches">,
  revision: number,
  sharedBase?: HomeDiscoverBase,
): Promise<HomeRankSource> {
  if (!Number.isSafeInteger(revision) || revision < 1) throw new RangeError("Invalid Discover shadow revision");
  if (context.hiddenKinds.length > 0) throw new RangeError("Discover shadow requires unrestricted public activity");
  const base = sharedBase ?? await readHomeDiscoverBase(db, query.window, query.stage, {
    ...context, includePresales: true, includeMobileMarket: true, includeLiveInputs: true, includeRollingChange: true,
    includeDexVolume: true, includeCurve: true, includeRecentBuys: true, includeRecentBuyUsd: true,
  });
  const { page, total } = selectHomeDiscoverPage(base, query, null);
  const rows = page.map((candidate): HomeRankSnapshot["rows"][number] => {
    const key = candidate.facts.presale_id ?? candidate.coinType;
    const market = base.dexVolumes?.get(candidate.coinType);
    const dex = market?.volume;
    // The base's DEX read counted the swaps in the same scan as their volume.
    const trades = candidate.sale ? null : market?.swaps.count ?? null;
    const sides = base.sides.filter(row => row.sale === key);
    const amounts = ["trade_buy", "trade_sell", "presale_commit"].flatMap(kind => totalsOf(sides.filter(row => row.kind === kind)));
    const priced = amounts.flatMap(amount => amount.usd === null ? [] : [amount.usd]);
    const volume = dex ? dex.usd : priced.length ? priced.reduce(addDecimal) : null;
    return {
      key, coin_type: candidate.coinType, ...coinLabel({ coinType: candidate.coinType, symbol: candidate.facts.symbol, name: candidate.facts.name }),
      icon_url: candidate.facts.icon_url || null, lifecycle: candidate.facts.lifecycle, venue: candidate.facts.venue, score: candidate.score,
      volume_source: dex ? "dex_volume" : "activity",
      volume_usd: volume, volume_complete: dex?.usd_complete ?? (volume !== null && amounts.every(amount => amount.usd_complete)),
      volume_below_cent: !dex && volume !== null && !/[1-9]/.test(volume) && amounts.some(amount => amount.usd !== null && /[1-9]/.test(amount.atoms)),
      activity_events: Number(candidate.counts?.events ?? 0), participants: Number(candidate.counts?.participants ?? 0),
      // The physical-swap view lacks trader identities. Only an empty covered window proves zero traders.
      trade_scope: trades === null ? null : "cetus_bluefin", trades, traders: trades === 0 ? 0 : null,
      ...(trades !== null && market?.swaps.sides && { trade_sides: market.swaps.sides }),
    };
  });
  const snapshot: HomeRankSnapshot = { kind: "home_discover_24h", revision, clock_ms: base.bounds.clockMs, dex_clock_ms: base.bounds.dexClockMs ?? null, market_checkpoint: base.bounds.marketCheckpoint,
    presale_checkpoint: base.bounds.presaleCheckpoint, total, rows };
  return { snapshot, asOf: base.asOf };
}

/** The one-shot projection can also compare historical source cuts. */
export async function readDiscoverShadow(...args: Parameters<typeof readDiscoverRankSource>): Promise<HomeRankSnapshot> {
  return (await readDiscoverRankSource(...args)).snapshot;
}
