import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { liveCoinSql, visibleSaleSql } from "@blast/core/modules/social/read-model/test-markets.ts";
import type { HomeCoinsByIds, HomeV1Window } from "@blast/core/modules/social/contracts/home.ts";
import type { ReadCache } from "../read-cache.ts";

type Clock = Pick<HomeCoinsByIds, "as_of" | "clock_ms">;
export type MarketSnapshot = Clock & {
  excluded: boolean;
  coin: HomeCoinsByIds["coins"][number] | null;
  volume: NonNullable<HomeCoinsByIds["pool_volumes"]>[string];
};

// An absent row can also be new or temporarily unavailable. Classify just the
// misses in one read, once per cache fill, without disclosing any other keys.
export async function classifyMissing(db: ReadableDatabase, page: HomeCoinsByIds): Promise<HomeCoinsByIds> {
  if (!page.missing.length) return page;
  const { rows } = await db.read<{ id: string }>(`SELECT requested.id FROM unnest($1::text[]) requested(id)
    WHERE NOT (${liveCoinSql("requested.id")} AND ${visibleSaleSql("requested.id")})`, [page.missing]);
  return { ...page, excluded: rows.map(row => row.id) };
}

type Load = (ids: readonly string[]) => Promise<HomeCoinsByIds>;

/** Reserve each key before reading. Concurrent lists join pending keys. The first
 * microtask starts all cache loaders, the next sends their misses in one read. */
function readGroup(ids: readonly string[], scope: string, cache: ReadCache<MarketSnapshot>, load: Load, readAt: (at: number) => void) {
  const misses: string[] = [];
  let batch: Promise<HomeCoinsByIds> | undefined;
  return ids.map(id => cache.read(JSON.stringify([scope, id]), async () => {
    misses.push(id);
    batch ??= Promise.resolve().then(() => load(misses));
    const page = await batch;
    const coin = page.coins.find(row => (row.presale_id ?? row.coin_type) === id) ?? null;
    if (!coin && !page.missing.includes(id)) throw new Error("Unaccounted public market key");
    return { coin, excluded: !coin && !!page.excluded?.includes(id), volume: coin ? page.pool_volumes?.[coin.coin_type] ?? null : null, as_of: page.as_of, clock_ms: page.clock_ms };
  }, (_, at) => readAt(at)).then(row => [id, row] as const));
}

/** Each row keeps its own source. Neither aggregate clock may advance on a partial hit. */
export async function readMarketBatch(
  ids: readonly string[], window: HomeV1Window, scope: string, cache: ReadCache<MarketSnapshot>,
  load: Load, readAt: (at: number) => void, includeVisibility = false,
): Promise<HomeCoinsByIds> {
  const rows = new Map(await Promise.all(readGroup(ids, scope, cache, load, readAt)));
  const coins: HomeCoinsByIds["coins"][number][] = [];
  const missing: string[] = [];
  const poolVolumes: Record<string, MarketSnapshot["volume"]> = {};
  const clocks: Record<string, Clock> = {};
  let oldest: Clock["as_of"] | undefined;
  let earliest = Infinity;
  for (const id of ids) {
    const { coin, volume, as_of, clock_ms } = rows.get(id)!;
    if (coin) {
      coins.push(coin);
      poolVolumes[coin.coin_type] = volume;
    } else missing.push(id);
    clocks[id] = { as_of, clock_ms };
    earliest = Math.min(earliest, clock_ms);
    if (!oldest || as_of.timestamp_ms < oldest.timestamp_ms ||
      (as_of.timestamp_ms === oldest.timestamp_ms && as_of.checkpoint < oldest.checkpoint)) oldest = as_of;
  }
  if (!oldest) throw new Error("Empty public market batch");
  const visibility = includeVisibility ? { excluded: missing.filter(id => rows.get(id)!.excluded) } : {};
  return { coins, missing, ...visibility, window, pool_volumes: poolVolumes, as_of: oldest, clock_ms: earliest, row_clocks: clocks };
}
