import type { QueryClient, QueryKey } from "@tanstack/react-query";
import { HOME_WINDOW_MS } from "@blast/core/modules/social/contracts/home.ts";
import { indexedPoolCoin } from "@blast/core/modules/social/portfolio/core-coins.ts";
import { PORTFOLIO_PRICE_MAX_AGE_MS } from "@blast/core/modules/social/contracts/portfolio.ts";
import { pollInterval, spreadMs } from "#web/lib/query/polling.ts";
import type { AppHome } from "@blast/core/web/contracts/app-home.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { PUBLIC_STALE_MS } from "#web/lib/query/client.ts";
import { publicJson, publicReadSignal } from "../public-json.ts";
import { homeMarketBatchReadSchema } from "@blast/core/web/contracts/home-read-schemas.ts";
import { HOME_COINS_MAX_IDS, socialHomeCoinsPath, withHomeMarketDetails, withHomeRowDetails, type HomeCoin, type HomeCoinsByIds, type HomeV1Window } from "@blast/core/web/contracts/home.ts";

/** Display lists only. The coin terminal and transaction paths still read their own exact snapshots. */
type MarketDetail = "market" | "row";

function marketBatchPath(ids: readonly string[], window: HomeV1Window, detail: MarketDetail) {
  return detail === "row" ? withHomeRowDetails(socialHomeCoinsPath(ids, window))
    : withHomeMarketDetails(socialHomeCoinsPath(ids, window, 1));
}

type Clock = Pick<HomeCoinsByIds, "as_of" | "clock_ms">;
export type MarketPage = HomeCoinsByIds & {
  readonly excluded?: readonly string[];
  readonly row_clocks?: Readonly<Record<string, Clock>>;
};
type MarketSnapshot = Clock & {
  readonly coin: HomeCoin | null;
  readonly excluded?: boolean;
  readonly volume?: NonNullable<HomeCoinsByIds["pool_volumes"]>[string];
};

// A market can be legitimate without a price row (majors, opening rounds).
// A negative header read alone cannot establish that it is safe to show.
export function unlistedKeys(page: MarketPage) {
  if (!page.excluded) return [];
  const excluded = new Set(page.excluded);
  return page.missing.filter(id => !excluded.has(id));
}

export function marketClock(page: Clock & Pick<MarketPage, "row_clocks">, id: string): Clock {
  const { as_of, clock_ms } = page.row_clocks?.[id] ?? page;
  return { as_of, clock_ms };
}

function exactOnly(id: string) {
  const pool = id.includes("::") && indexedPoolCoin(id);
  return !!pool && "trackingStartedAtMs" in pool;
}

// Index immutable TanStack answers once. Evicting a page releases its index too.
const indexes = new WeakMap<object, ReadonlyMap<string, MarketSnapshot>>();
function marketSnapshots(page: MarketPage | AppHome) {
  const cached = indexes.get(page);
  if (cached) return cached;
  const rows = new Map<string, MarketSnapshot>();
  const coins = "columns" in page ? Object.values(page.columns).flat() : page.coins;
  for (const coin of coins) {
    const id = coin.presale_id ?? coin.coin_type;
    rows.set(id, { ...marketClock(page, id), coin, volume: "pool_volumes" in page ? page.pool_volumes?.[coin.coin_type] : undefined });
  }
  if ("missing" in page) {
    const excluded = page.excluded && new Set(page.excluded);
    for (const id of page.missing ?? []) rows.set(id, { ...marketClock(page, id), coin: null, excluded: excluded?.has(id) });
  }
  // A mixed legacy read cannot confirm or rule out an exact-only registration.
  if (rows.size > 1) for (const id of rows.keys()) if (exactOnly(id)) rows.delete(id);
  indexes.set(page, rows);
  return rows;
}

function marketPage(ids: readonly string[], window: HomeV1Window, rows: ReadonlyMap<string, MarketSnapshot>): MarketPage {
  const coins: HomeCoin[] = [];
  const missing: string[] = [];
  const clocks: Record<string, Clock> = {};
  const volumes: Record<string, NonNullable<MarketSnapshot["volume"]> | null> = {};
  let earliest = Infinity;
  let oldest: Clock["as_of"] | undefined;
  for (const id of ids) {
    const row = rows.get(id);
    if (!row) throw new Error("Missing market snapshot");
    if (row.coin) coins.push(row.coin);
    else missing.push(id);
    if (row.coin && row.volume !== undefined) volumes[row.coin.coin_type] = row.volume;
    clocks[id] = { as_of: row.as_of, clock_ms: row.clock_ms };
    earliest = Math.min(earliest, row.clock_ms);
    if (!oldest || newerThan(oldest, row.as_of)) oldest = row.as_of;
  }
  if (!oldest) throw new Error("Empty market batch");
  const excluded = missing.every(id => rows.get(id)?.excluded !== undefined)
    ? missing.filter(id => rows.get(id)?.excluded) : undefined;
  return { coins, missing, excluded, window, pool_volumes: volumes, clock_ms: earliest, as_of: oldest, row_clocks: clocks };
}

const MINUTE = 60_000;

function newerThan(a: Clock["as_of"], b: Clock["as_of"]) {
  return a.timestamp_ms > b.timestamp_ms || (a.timestamp_ms === b.timestamp_ms && a.checkpoint > b.checkpoint);
}

function compatibleList(key: QueryKey, detail: MarketDetail) {
  const level = key.at(-1);
  return level === "row_details" || level === "list_details" || (detail === "market" && level === "rolling_market_details");
}

// Read only public query families. A private Following page describes the viewer's traders,
// not the whole pool. A coin page has richer figures than a list, never the other way round.
export function cachedMarkets(client: QueryClient, ids: readonly string[], window: HomeV1Window, detail: MarketDetail, now: number) {
  const wanted = new Set(ids);
  const rows = new Map<string, MarketSnapshot>();
  const consider = (page: MarketPage | AppHome) => {
    if (!page.as_of || (detail === "row" && page.window !== window)) return;
    const index = marketSnapshots(page);
    for (const id of wanted) {
      const row = index.get(id);
      // Header reads have no visibility decision. They must not shadow a
      // classified miss at the same checkpoint when a new batch is composed.
      if (!row || (!row.coin && row.excluded === undefined)) continue;
      const previous = rows.get(id);
      if (previous && !newerThan(row.as_of, previous.as_of)) continue;
      // The board suppresses changes on quiet markets. It cannot prove the price was removed.
      if ("columns" in page && row.coin?.change_24h_bps == null) continue;
      rows.set(id, row);
    }
  };
  const publicPages = <T>(queryKey: QueryKey) => client.getQueriesData<T>({
    queryKey, predicate: ({ state }) => state.status === "success" && !state.isInvalidated &&
      !state.fetchFailureCount && now - state.dataUpdatedAt < PORTFOLIO_PRICE_MAX_AGE_MS,
  });
  for (const [key, page] of publicPages<MarketPage>(queryKeys.home.coinLists)) {
    if (page && compatibleList(key, detail)) consider(page);
  }
  for (const [key, page] of publicPages<MarketPage>(queryKeys.home.discoveries)) {
    if (page && String(key.at(-1)).includes("rolling_change=1") && (detail === "market" || String(key.at(-1)).includes("trader_stats=1"))) consider(page);
  }
  if (detail === "market") {
    for (const [, board] of publicPages<AppHome>(queryKeys.appHomeLists)) {
      if (board?.columns) consider(board);
    }
  }
  return rows;
}

function expiresAt({ coin, as_of, excluded }: MarketSnapshot) {
  if (!coin) return excluded === undefined ? 0 : as_of.timestamp_ms + PUBLIC_STALE_MS;
  if ("retainedMarketAsOf" in coin || "traderStatsAsOfMs" in coin) return 0;
  const until = coin.live_inputs?.open_24h_until_ms ?? coin.live_inputs?.baselines_until_ms;
  return Math.min(as_of.timestamp_ms + MINUTE, until ?? Infinity,
    coin.change_24h_from_ms == null ? Infinity : coin.change_24h_from_ms + HOME_WINDOW_MS["24h"]);
}

// Keep the usual same-key deduplication for seeds and fresh answers. A composed
// list must become stale as soon as its first source expires.
export function marketStaleTime({ state }: { state: { data?: MarketPage; dataUpdatedAt: number } }) {
  if (!state.data?.as_of) return PUBLIC_STALE_MS;
  let remaining = PUBLIC_STALE_MS;
  for (const row of marketSnapshots(state.data).values()) {
    remaining = Math.min(remaining, expiresAt(row) - state.dataUpdatedAt);
  }
  return Math.max(0, remaining);
}

// Reusing a 55s-old answer must not start another full minute on the clock.
// Preserve the stagger and ordinary backoff if the source itself is lagging.
export function marketPoll(query: Parameters<typeof pollInterval>[1] & { state: { data?: Pick<MarketPage, "as_of"> } }) {
  const interval = pollInterval(MINUTE, query);
  const { data, dataUpdatedAt, errorUpdatedAt } = query.state;
  if (!data?.as_of || errorUpdatedAt > dataUpdatedAt) return interval;
  const age = dataUpdatedAt - data.as_of.timestamp_ms;
  return age > 0 && age < MINUTE ? Math.min(interval, Math.max(5_000, spreadMs(MINUTE, dataUpdatedAt) - age)) : interval;
}

type Rows = ReadonlyMap<string, MarketSnapshot>;

/** One read answers a limited number of coins, so a longer list is asked for in parts. */
async function readMarkets(ids: readonly string[], window: HomeV1Window, detail: MarketDetail, signal?: AbortSignal): Promise<Rows> {
  const rest = ids.slice(HOME_COINS_MAX_IDS);
  if (rest.length) {
    const parts = await Promise.all([ids.slice(0, HOME_COINS_MAX_IDS), rest].map(part => readMarkets(part, window, detail, signal)));
    return new Map(parts.flatMap(rows => [...rows]));
  }
  const page = await publicJson<MarketPage>(marketBatchPath(ids, window, detail) + "&by_coin=1&visibility=1",
    "Your followed coins", homeMarketBatchReadSchema, { signal: publicReadSignal(signal) });
  if (page.window !== window) throw new Error("Wrong market window");
  return marketSnapshots(page);
}

type Asked = Readonly<{ by: QueryKey; answer: Promise<Rows> }>;
const askedCoins = new WeakMap<QueryClient, Map<string, Asked>>();

/**
 * The strip's coins, each asked for once at a time. Opening another coin changes the strip by one, often before the
 * strip it replaces has its answer. That answer is waited for, as it would be reused a moment later from the cache,
 * unless its read was marked old or called off meanwhile.
 */
async function askOnce(client: QueryClient, key: QueryKey, ids: readonly string[], read: (ids: readonly string[]) => Promise<Rows>): Promise<Rows> {
  const asked = askedCoins.get(client) ?? new Map<string, Asked>();
  askedCoins.set(client, asked);
  const onItsWay = (id: string) => {
    const state = client.getQueryState(asked.get(id)?.by ?? []);
    return state?.fetchStatus === "fetching" && !state.isInvalidated;
  };
  const unasked = ids.filter(id => !onItsWay(id));
  if (unasked.length) {
    const answer = read(unasked).finally(() => {
      for (const id of unasked) if (asked.get(id)?.answer === answer) asked.delete(id);
    });
    for (const id of unasked) asked.set(id, { by: key, answer });
  }
  const answers = await Promise.all(new Set(ids.map(id => asked.get(id)?.answer)));
  return new Map(answers.flatMap(rows => [...rows ?? []]));
}

/** Without a `signal` the read is the strip's (`recentCoinsQuery`): it outlives its page and shares its answers. */
export async function readMarketList(
  client: QueryClient, key: QueryKey, ids: readonly string[], window: HomeV1Window, detail: MarketDetail, signal?: AbortSignal,
): Promise<MarketPage> {
  // Only an explicit single-key read can resolve a pre-catalog market.
  if (ids.length > 1 && ids.some(exactOnly)) return publicJson<MarketPage>(marketBatchPath(ids, window, detail), "Your followed coins", homeMarketBatchReadSchema, { signal: publicReadSignal(signal) });
  const now = Date.now();
  const rows = client.getQueryState(key)?.isInvalidated ? new Map<string, MarketSnapshot>() : cachedMarkets(client, ids, window, detail, now);
  const misses = ids.filter(id => {
    const row = rows.get(id);
    return !row || row.as_of.timestamp_ms > now || expiresAt(row) <= now;
  });
  if (misses.length) {
    const read = (asked: readonly string[]) => readMarkets(asked, window, detail, signal);
    const freshRows = await (signal ? read(misses) : askOnce(client, key, misses, read));
    for (const id of misses) {
      const row = freshRows.get(id);
      if (!row) throw new Error("Missing market result");
      rows.set(id, row);
    }
  }
  return marketPage(ids, window, rows);
}
