import type { HomeTrendingWindow } from "@blast/core/modules/social/contracts/home.ts";
import type { AsOf } from "@blast/core/modules/social/contracts/items.ts";

import { SHARED_READ_TTL_MS, sharedLoad, type SharedPublicRead } from "../read-cache.ts";
import type { FactsRow } from "./coins.ts";
import type { HomeBounds } from "./sql.ts";

export type DiscoverSnapshot = Readonly<{
  window: HomeTrendingWindow;
  asOf: AsOf;
  bounds: HomeBounds;
  requestMs: number;
}>;

type DiscoverRead = Readonly<{
  snapshot: DiscoverSnapshot;
  facts: ReadonlyMap<string, FactsRow>;
}>;

export type DiscoverSharing = Readonly<{
  shared: SharedPublicRead;
  now: () => number;
  readAt?: (ms: number) => void;
  /**
   * A scheduled reader's: it always reads for itself, and leaves what it read for the requests after it. All of it
   * dates from here (epoch ms), before its transaction took its snapshot: a late statement still answers from then.
   */
  snapshotMs?: number;
}>;

/** One read for the fleet. Its key must hold everything the answer depends on, but for what the indexer writes meanwhile: its read time counts in the list's age. */
export async function sharedAnswer<T>(cache: DiscoverSharing | undefined, key: string, load: () => Promise<T>): Promise<T> {
  if (!cache) return load();
  const { shared, now, readAt, snapshotMs } = cache;
  if (snapshotMs === undefined) return sharedLoad(shared, key, load, now)((ms) => readAt?.(ms));
  const value = await load();
  leave(shared, key, { readAtMs: snapshotMs, value });
  return value;
}

/** Leaving an answer must not hold up or fail the reader. */
function leave<T extends Readonly<{ readAtMs: number }>>(shared: SharedPublicRead, key: string, record: T): void {
  void shared.put?.(key, record, SHARED_READ_TTL_MS, record.readAtMs).catch(() => {});
}

type FactsTable = Readonly<{
  columns: readonly (keyof FactsRow)[];
  rows: readonly (readonly (FactsRow[keyof FactsRow])[])[];
}>;

// The SQL selects the same columns for every row in a given scope. Store their
// names once. The scope determines which optional columns are present.
function pack(facts: ReadonlyMap<string, FactsRow>): FactsTable {
  const first = facts.values().next().value;
  const columns = first ? Object.keys(first) as (keyof FactsRow)[] : [];
  const rows = Array.from(facts.values(), (fact) => columns.map((column) => fact[column]));
  return { columns, rows };
}

function unpack({ columns, rows }: FactsTable): ReadonlyMap<string, FactsRow> {
  return new Map(rows.map((row) => {
    const fact = Object.fromEntries(columns.map((column, i) => [column, row[i]])) as FactsRow;
    return [fact.presale_id ?? fact.coin_type, fact];
  }));
}

/** Share the database facts and their clock. Each process reads its own activity rows. */
export async function readDiscoverFacts(cache: DiscoverSharing, key: string, load: () => Promise<DiscoverRead>): Promise<DiscoverRead> {
  const storeKey = `home.discover-facts:v1:${key}`;
  let local: DiscoverRead | undefined;
  const loadRecord = async (readAtMs: number) => {
    local = await load();
    return { version: 1, readAtMs, snapshot: local.snapshot, table: pack(local.facts) };
  };
  if (cache.snapshotMs !== undefined) {
    leave(cache.shared, storeKey, await loadRecord(cache.snapshotMs));
    return local!;
  }
  const stored = await cache.shared(storeKey, () => loadRecord(cache.now()), SHARED_READ_TTL_MS, (value) => value.readAtMs);
  if (!local && (stored?.version !== 1 || !Number.isFinite(stored.readAtMs) || cache.now() - stored.readAtMs >= SHARED_READ_TTL_MS)) return load();
  cache.readAt?.(stored.readAtMs);
  return local ?? { snapshot: stored.snapshot, facts: unpack(stored.table) };
}

/** The facts of the paid coins one shared list leaves out, read once for that list's own clock. */
export async function readPaidFacts(
  cache: DiscoverSharing | undefined,
  listKey: string,
  { requestMs, bounds }: DiscoverSnapshot,
  ids: readonly string[],
  load: () => Promise<ReadonlyMap<string, FactsRow>>,
): Promise<ReadonlyMap<string, FactsRow>> {
  return unpack(await sharedAnswer(cache, `home.promoted-facts:v1:${JSON.stringify([listKey, requestMs, bounds.clockMs, bounds.marketCheckpoint, ids])}`, async () => pack(await load())));
}
