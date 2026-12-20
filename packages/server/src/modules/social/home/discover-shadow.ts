import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { encodeHomeRankSnapshot, homeRankKind, type HomeRankSnapshot, type HomeRankWindow } from "@blast/core/modules/social/contracts/home-rank.ts";
import type { AsOf } from "@blast/core/modules/social/contracts/items.ts";
import { coinLabel } from "@blast/core/modules/social/contracts/financial-wire.ts";
import { HOME_DEFAULT_QUERY, type HomeCoinsPage } from "@blast/core/modules/social/contracts/home.ts";
import type { HomeRecentVolume } from "@blast/core/modules/social/contracts/home-schemas.ts";
import { HOME_TRENDING_SEED_QUERY } from "@blast/core/modules/social/contracts/home-trending-seed.ts";
import { addDecimal, totalsOf } from "./aggregate.ts";
import { isFillingCurve, readHomeDiscoverBase, selectHomeDiscoverPage, type HomeDiscoverBase, type HomeReadContext } from "./coins.ts";
import { readHomeRecentVolumes } from "./dex-volume.ts";

export const encodeDiscoverShadow = encodeHomeRankSnapshot;

export type HomeRankSource = Readonly<{
  snapshot: HomeRankSnapshot;
  asOf: AsOf;
  recentVolume?: ReadonlyMap<string, HomeRecentVolume>;
  trendingSeed?: HomeCoinsPage;
  filteredSnapshot?: HomeRankSnapshot;
  filteredSeed?: HomeCoinsPage;
}>;

/** Read rank and Home's slowest committed pipeline time from the same replica snapshot. */
export async function readDiscoverRankSource(
  db: ReadableDatabase,
  context: Pick<HomeReadContext, "nowMs" | "hiddenKinds" | "terms" | "trackedPoolMarket" | "trackedPoolLaunches" | "includeRecentVolume" | "includePromoted">,
  revision: number,
  window: HomeRankWindow = "1h",
  { sharedBase, seedTrending = false, includeFiltered = false }: Readonly<{ sharedBase?: HomeDiscoverBase; seedTrending?: boolean; includeFiltered?: boolean }> = {},
): Promise<HomeRankSource> {
  if (!Number.isSafeInteger(revision) || revision < 1) throw new RangeError("Invalid Discover shadow revision");
  if (context.hiddenKinds.length > 0) throw new RangeError("Discover shadow requires unrestricted public activity");
  // Trending's order: the window's dollars first (`homeOrder("trending")`), the same for Blast and outside coins.
  const query = { ...HOME_DEFAULT_QUERY, window, sort: "trending" as const, presales: true };
  // The live rank is what the browser orders its rows by, so it has to carry
  // Trending's paid spots too; a rank without them would undo the placement a
  // moment after the page loads. `includePromoted` comes from the caller,
  // because the Dev publisher reads a replica without that table.
  const base = sharedBase ?? await readHomeDiscoverBase(db, window, query.stage, {
    ...context, includePresales: true, includeMobileMarket: true, includeLiveInputs: true, includeRollingChange: true,
    includeDexVolume: true, includeCurve: true,
  });
  // The HTTP seed can show two more rows than the compact socket ranking.
  const selection = seedTrending ? { ...query, limit: HOME_TRENDING_SEED_QUERY.limit } : query;
  const ordinary = selectHomeDiscoverPage(base, selection, null, context.nowMs);
  const filtered = includeFiltered && window === "24h"
    ? selectHomeDiscoverPage(base, { ...selection, hideZeroTrades: true }, null, context.nowMs)
    : undefined;
  const trading = context.includeRecentVolume
    ? [...new Set([...ordinary.page, ...(filtered?.page ?? [])])].filter(({ facts }) => isFillingCurve(facts) || facts.lifecycle === "migrated")
    : [];
  const volumeByType = await readHomeRecentVolumes(db, trading.map(({ facts }) => facts), base.bounds, base.kinds);
  const recentVolume = new Map(trading.flatMap(({ coinType, facts }) => {
    const volume = volumeByType.get(coinType);
    return volume ? [[facts.presale_id ?? coinType, volume] as const] : [];
  }));
  const project = ({ page, total, paidUntil }: typeof ordinary): HomeRankSnapshot => {
    const rows = page.slice(0, query.limit).map((candidate): HomeRankSnapshot["rows"][number] => {
      const key = candidate.facts.presale_id ?? candidate.coinType;
      const market = base.dexVolumes?.get(candidate.coinType);
      const dex = market?.volume;
      const trades = candidate.sale ? null : market?.swaps.count ?? null;
      const sides = base.sides.filter(row => row.sale === key);
      const amounts = ["trade_buy", "trade_sell", "presale_commit"].flatMap(kind => totalsOf(sides.filter(row => row.kind === kind)));
      const priced = amounts.flatMap(amount => amount.usd === null ? [] : [amount.usd]);
      const volume = dex ? dex.usd : priced.length ? priced.reduce(addDecimal) : null;
      const shortVolume = recentVolume.get(key);
      const until = paidUntil.get(key);
      return {
        key, coin_type: candidate.coinType, ...coinLabel({ coinType: candidate.coinType, symbol: candidate.facts.symbol, name: candidate.facts.name }),
        icon_url: candidate.facts.icon_url || null, lifecycle: candidate.facts.lifecycle, venue: candidate.facts.venue, score: candidate.score,
        volume_source: dex ? "dex_volume" : "activity",
        volume_usd: volume, volume_complete: dex?.usd_complete ?? (volume !== null && amounts.every(amount => amount.usd_complete)),
        volume_below_cent: !dex && volume !== null && !/[1-9]/.test(volume) && amounts.some(amount => amount.usd !== null && /[1-9]/.test(amount.atoms)),
        ...(shortVolume && { volume_5m: shortVolume }),
        ...(until !== undefined && { promoted_until_ms: until }),
        activity_events: Number(candidate.counts?.events ?? 0), participants: Number(candidate.counts?.participants ?? 0),
        // The physical-swap view lacks trader identities. Only an empty covered window proves zero traders.
        trade_scope: trades === null ? null : "cetus_bluefin", trades, traders: trades === 0 ? 0 : null,
        ...(trades !== null && market?.swaps.sides && { trade_sides: market.swaps.sides }),
      };
    });
    return { kind: homeRankKind(window), revision, clock_ms: base.bounds.clockMs, dex_clock_ms: base.bounds.dexClockMs ?? null, market_checkpoint: base.bounds.marketCheckpoint,
      presale_checkpoint: base.bounds.presaleCheckpoint, total, rows };
  };
  return { snapshot: project(ordinary), asOf: base.asOf, ...(seedTrending && { recentVolume }),
    ...(filtered && { filteredSnapshot: project(filtered) }) };
}

/** The one-shot projection can also compare historical source cuts. */
export async function readDiscoverShadow(...args: Parameters<typeof readDiscoverRankSource>): Promise<HomeRankSnapshot> {
  return (await readDiscoverRankSource(...args)).snapshot;
}
