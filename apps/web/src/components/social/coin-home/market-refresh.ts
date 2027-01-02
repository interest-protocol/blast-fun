import { PublicError, withoutDiagnostic } from "#web/lib/errors.ts";
import { recheckFailed, retryDelay, shouldRetry } from "#web/lib/query/client.ts";
import type { HomeCoin } from "@blast/core/web/contracts/home.ts";
import { readAsOf } from "#web/components/social/prices/read-as-of.ts";
import { newestAnswer } from "#web/lib/newest-answer.ts";
import { homeCoinKey } from "./home-model";

export function retryMarketRead(attempt: number, error: Error): boolean {
  if (typeof document !== "undefined" && document.visibilityState === "hidden") return false;
  return attempt < 3 && (error instanceof PublicError && error.httpStatus === 429 || shouldRetry(attempt, error));
}

export function marketRetryDelay(attempt: number, error: Error): number {
  return Math.max(retryDelay(attempt), error instanceof PublicError ? (error.retryAfterSeconds ?? 0) * 1_000 : 0);
}

type MarketQuery = Parameters<typeof recheckFailed>[0];
const retryAfterByQuery = new WeakMap<MarketQuery, Readonly<{ until: number; error: PublicError }>>();
/** A timer set for the deadline can fire just before it: such a read waits out the rest rather than fail. */
const TIMER_SLACK_MS = 50;

/** The server's last refusal while its wait still runs, with what is left of that wait. */
function refusalStanding(query: MarketQuery | undefined): PublicError | null {
  const asked = query && retryAfterByQuery.get(query);
  const left = asked ? asked.until - Date.now() : 0;
  if (!asked || left <= TIMER_SLACK_MS) return null;
  const { code, requestId, httpStatus, message } = asked.error;
  return new PublicError(withoutDiagnostic(message), { code, requestId, httpStatus, retryAfterSeconds: Math.ceil(left / 1_000) });
}

/**
 * Keep the server's deadline even if unmount aborts a pending retry and TanStack reverts its state. Whatever asks
 * before it (a page opened again, a poll, a return) gets the same refusal without a request.
 */
export async function readMarketWithCooldown<T>(query: MarketQuery | undefined, read: () => Promise<T>): Promise<T> {
  const refusal = refusalStanding(query);
  if (refusal) throw refusal;
  for (let left; (left = marketRetryAfterAt(query) - Date.now()) > 0;) await new Promise((resolve) => setTimeout(resolve, left));
  try {
    const data = await read();
    if (query) retryAfterByQuery.delete(query);
    return data;
  } catch (error) {
    if (query && error instanceof PublicError && error.retryAfterSeconds) {
      retryAfterByQuery.set(query, { until: Date.now() + error.retryAfterSeconds * 1_000, error });
    }
    throw error;
  }
}

/** The explicit Retry-After deadline for this cached read. */
export function marketRetryAfterAt(query: MarketQuery | undefined): number {
  return query ? retryAfterByQuery.get(query)?.until ?? 0 : 0;
}

/** An automatic read waits for the server's deadline and the existing failed-read backoff. */
export function marketReadCoolingDown(query: MarketQuery | undefined, nowMs: number): boolean {
  if (!query) return false;
  const delay = recheckFailed(query);
  if (delay !== false && nowMs < query.state.errorUpdatedAt + delay) return true;
  return nowMs < marketRetryAfterAt(query);
}

type SourceTime = { as_of?: { checkpoint?: number; timestamp_ms?: number; lag_ms?: number }; clock_ms?: number };

function sourceTime(page: unknown, coin: HomeCoin): SourceTime | undefined {
  const snapshot = page as (SourceTime & { row_clocks?: Record<string, SourceTime> }) | undefined;
  return snapshot?.row_clocks?.[homeCoinKey(coin)] ?? snapshot;
}

/**
 * One period's opening price in one of Home's answers, with what is of that answer alone: the move it says and the price that is
 * of, when it was so, how long it is good for, and the checkpoint of its page, never that of the price. `fromMs`: when the period
 * began, where that is not one period before. `asOfMs` is undefined where its page does not say, and null once it is kept from such a page.
 */
export type HomeOpening = Readonly<{
  open: string | null; bps: number | null; usd: string | null; fromMs?: number | undefined; untilMs: number; asOfMs: number | null | undefined; checkpoint: number;
}>;
/** The checkpoint of a period that no answer has come with: any other is newer. */
export const NONE_CAME = -1;
export type HomeOpenings = Readonly<Record<"1h" | "24h", HomeOpening>>;
type HomeAnswer = Readonly<{ checkpoint: number; asOfMs: number | undefined }>;
type KeptOpenings = Readonly<{ openings?: HomeOpenings; newestAnswer?: HomeAnswer }>;

/**
 * What `coin` itself says of the two. The day of a coin with market values from an earlier page is of that page, and its hour
 * of its own. A listed coin without a price of its own could not be read, so a period it says nothing of did not come (`NONE_CAME`).
 */
function sentOpenings(page: unknown, coin: HomeCoin): HomeOpenings {
  const asOf = sourceTime(page, coin)?.as_of;
  const inputs = coin.live_inputs;
  const kept = "retainedMarketAsOf" in coin;
  const unread = kept || (coin.lifecycle === "migrated" && coin.price_usd === null);
  const own = { usd: coin.price_usd, untilMs: inputs?.open_24h_until_ms ?? inputs?.baselines_until_ms ?? Infinity };
  const came = (open: string | null, bps: number | null, checkpoint = NONE_CAME) => ({ open, bps, checkpoint: unread && open === null && bps === null ? NONE_CAME : checkpoint });
  return {
    "1h": { ...own, ...came(inputs?.open_1h_usd ?? null, kept ? null : coin.mobile_market?.change_1h_bps ?? null, asOf?.checkpoint), asOfMs: asOf?.timestamp_ms },
    "24h": { ...own, ...came(inputs?.open_24h_usd ?? null, coin.change_24h_bps, valuesPageCheckpoint(page, coin) ?? undefined), fromMs: coin.change_24h_from_ms, asOfMs: kept ? coin.retainedMarketAsOf as number | null : asOf?.timestamp_ms },
  };
}

/** The newest opening price of each period up to this answer (`keepOpenings`), each whole. */
export const homeOpenings = (page: unknown, coin: HomeCoin & KeptOpenings): HomeOpenings => coin.openings ?? sentOpenings(page, coin);

/**
 * Each period of a coin keeps the newest opening price Home has sent for it, with that answer's own time and checkpoint
 * (`HomeOpening`), through an answer without it and through an older one that comes late.
 */
export function keepOpenings<Page extends CoinsPage>(old: unknown, next: Page): Page {
  const before = new Map((old as Page | undefined)?.coins.map((coin) => [homeCoinKey(coin), { openings: homeOpenings(old, coin), answer: homeAnswer(old, coin) }]));
  return { ...next, coins: next.coins.map((coin) => {
    const [held, sent] = [before.get(homeCoinKey(coin)), sentOpenings(next, coin)];
    const keep = (period: keyof HomeOpenings): HomeOpening => {
      const last = held && { ...held.openings[period], asOfMs: held.openings[period].asOfMs ?? null };
      return newestAnswer(last, sent[period], ({ checkpoint }) => checkpoint)!;
    };
    return { ...coin, openings: { "1h": keep("1h"), "24h": keep("24h") }, newestAnswer: newestAnswer(held?.answer, homeAnswer(next, coin), ({ checkpoint }) => checkpoint) };
  }) };
}

/**
 * When, on this device's clock, an opening price of `asOfMs` was so, for a page answered at `answeredAt`: by the page's
 * own time (`readAsOf`), and less the age of one kept from an earlier page, which no later answer renews.
 */
export function openingReadAt(page: unknown, coin: HomeCoin, { asOfMs }: Pick<HomeOpening, "asOfMs">, answeredAt: number): number {
  const asOf = sourceTime(page, coin)?.as_of;
  const readAt = readAsOf(answeredAt, asOf);
  if (asOfMs === undefined) return readAt;
  return asOfMs !== null && asOf?.timestamp_ms !== undefined ? readAt - Math.max(0, asOf.timestamp_ms - asOfMs) : 0;
}

/** The checkpoint and time of Home's newest answer for `coin`, which an older page that comes late is not. */
export function homeAnswer(page: unknown, coin: HomeCoin & KeptOpenings): HomeAnswer {
  if (coin.newestAnswer) return coin.newestAnswer;
  const asOf = sourceTime(page, coin)?.as_of;
  return { checkpoint: asOf?.checkpoint ?? NONE_CAME, asOfMs: asOf?.timestamp_ms };
}

/** The checkpoint of the page that `coin`'s market values came with, which for values kept from an earlier page is that one's. */
export function valuesPageCheckpoint(page: unknown, coin: HomeCoin): number | null {
  if ("retainedMarketCheckpoint" in coin) return typeof coin.retainedMarketCheckpoint === "number" ? coin.retainedMarketCheckpoint : null;
  return sourceTime(page, coin)?.as_of?.checkpoint ?? null;
}

/** The checkpoint `coin`'s market values are of: the market's own, which can be past the page's, else the page's (`valuesPageCheckpoint`). A streamed price since then is newer. */
export function marketValuesCheckpoint(page: unknown, coin: HomeCoin): number | null {
  return coin.live_inputs?.price_checkpoint ?? valuesPageCheckpoint(page, coin);
}

type CoinsPage = Readonly<{ coins: readonly HomeCoin[] }>;
const DAY_MS = 86_400_000;

type DexDay = Pick<HomeCoin, "dex_volume" | "dex_swaps">;

/** The day of DEX trades of an earlier answer, on a coin whose newest answer has none. It is for the block that says its time, never for a figure of today. */
export type HeldDexDay = Readonly<{ heldDexDay?: DexDay }>;

/** The last count of `coin`'s day of DEX trades, for a reader that shows its time. */
export const lastDexCount = (coin: (HomeCoin & HeldDexDay) | null) => coin?.dex_swaps ?? coin?.heldDexDay?.dex_swaps;

/** A coin's day of DEX trades is one thing: its volume, count, sides and cutoff come from one count on the server. Without a cutoff it has no time. */
const ownDexDay = (coin: HomeCoin): DexDay | null => coin.dex_swaps ? { dex_volume: coin.dex_volume, dex_swaps: coin.dex_swaps } : null;

/** `coin` without its day of DEX trades once that is a day old: it then has no trade in common with now, so it is no volume and proves no quiet day. */
export function currentDexDay<Coin extends DexDay>(coin: Coin, nowMs: number | null): Coin {
  if (!coin.dex_swaps || nowMs === null || nowMs - coin.dex_swaps.to_ms < DAY_MS) return coin;
  return { ...coin, dex_volume: undefined, dex_swaps: undefined };
}

/**
 * The coin page takes each new answer whole. Only the day of DEX trades can go back between two answers: the one here
 * stays, whole, while the next is counted to an earlier time. An answer without that day says nothing of today, so the
 * header and the Checks have none, and the one here is only held for the block that says its time (`heldDexDay`).
 */
export function keepDexDay<Page extends CoinsPage>(old: unknown, next: Page): Page {
  const before = new Map((old as Page | undefined)?.coins.map((coin: HomeCoin & HeldDexDay) => [homeCoinKey(coin), ownDexDay(coin) ?? coin.heldDexDay]));
  return { ...next, coins: next.coins.map((coin) => {
    const [held, own] = [before.get(homeCoinKey(coin)), ownDexDay(coin)];
    if (!held || newestAnswer(held, own, (day) => day.dex_swaps!.to_ms) !== held) return coin;
    if (currentDexDay(held, sourceTime(next, coin)?.clock_ms ?? null) !== held) return coin;
    return own ? { ...coin, ...held } : { ...coin, heldDexDay: held };
  }) };
}

/** Keep the last observed market value, with its original timestamp, through partial failures. */
export function retainMarketValues<T extends Readonly<{ coins: readonly HomeCoin[] }>>(old: unknown, next: T): T {
  const previous = old && typeof old === "object" && "coins" in old && Array.isArray(old.coins) ? old.coins as HomeCoin[] : [];
  const byId = new Map(previous.map(coin => [homeCoinKey(coin), coin]));
  return { ...next, coins: next.coins.map(coin => {
    const before = byId.get(homeCoinKey(coin));
    if (coin.lifecycle !== "migrated" || coin.price_usd !== null || !before || before.coin_type !== coin.coin_type || before.price_as_of_ms === null) return coin;
    const retainedUntil = before.live_inputs?.open_24h_until_ms;
    const retainedCheckpoint = before.live_inputs?.price_checkpoint;
    const retainedAsOf = "retainedMarketAsOf" in before ? before.retainedMarketAsOf : sourceTime(old, coin)?.as_of?.timestamp_ms;
    const retained = { ...coin, retainedMarketAsOf: typeof retainedAsOf === "number" ? retainedAsOf : null, retainedMarketCheckpoint: valuesPageCheckpoint(old, before), price_usd: before.price_usd, price_as_of_ms: before.price_as_of_ms, fdv_usd: before.fdv_usd, change_24h_bps: before.change_24h_bps,
      ...(coin.live_inputs && {
        live_inputs: {
          total_supply: coin.live_inputs.total_supply,
          circulating_supply: coin.live_inputs.circulating_supply,
          open_1h_usd: coin.live_inputs.open_1h_usd,
          ...(coin.live_inputs.open_window_usd !== undefined && { open_window_usd: coin.live_inputs.open_window_usd }),
          ...(retainedCheckpoint !== undefined && { price_checkpoint: retainedCheckpoint }),
          open_24h_usd: before.live_inputs?.open_24h_usd ?? null,
          ...(retainedUntil !== undefined && { open_24h_until_ms: retainedUntil }),
          baselines_until_ms: before.live_inputs?.baselines_until_ms ?? 0,
        },
      }),
      ...(coin.mobile_market && before.mobile_market ? {
        mobile_market: { ...coin.mobile_market, market_cap_usd: before.mobile_market.market_cap_usd },
      } : {}),
    };
    if (before.change_24h_from_ms === undefined) delete retained.change_24h_from_ms;
    else retained.change_24h_from_ms = before.change_24h_from_ms;
    return retained;
  }) };
}

/**
 * How old a coin's last-known `trader_stats` may get while they stand in for refreshes that lack them. Ours, not
 * measured: it covers the edge serving a page that missed the holder-health budget (`s-maxage` up to 10 s plus
 * `stale-while-revalidate` 20 s, so about 30 s) with room for one more refresh. Past it the figures may be wrong
 * (a 5m net beside no trades), or the server stopped sending them on purpose (trades hidden), so the row shows none.
 */
export const TRADER_STATS_HOLD_MS = 60_000;

/** The server clock of the page a held row's `trader_stats` came from (`keepTraderStats`); absent on a row that carries its own. */
export type HeldTraderStats = Readonly<{ traderStatsAsOfMs?: number }>;

/**
 * Keep each coin's last-known `trader_stats` through a refresh that lacks them, while they are at most
 * `TRADER_STATS_HOLD_MS` older than the new page: their age is the server clock (`clock_ms`) of the page they came
 * from, stamped on the row as `traderStatsAsOfMs`, so a cached page reopened later gets no extra time. The server
 * drops the field from a whole page when its holder-health read misses its budget, and the edge can serve that page
 * for a few seconds; only a row that carries the field replaces it. Same key means same window; a row of another
 * window, or a coin that was not on the last page, is never kept. The display applies the same bound as time passes
 * (`traderHealthOf`), for when no refresh lands. A net from a server older than `net_as_of_ms` keeps its own read's
 * time, so a newer live frame still wins.
 */
export function keepTraderStats<T extends Readonly<{ coins: readonly HomeCoin[] }>>(old: unknown, next: T): T {
  const previous = old && typeof old === "object" && "coins" in old && Array.isArray(old.coins) ? old.coins as (HomeCoin & HeldTraderStats)[] : [];
  const byId = new Map(previous.flatMap((coin) => coin.trader_stats ? [[homeCoinKey(coin), coin] as const] : []));
  if (byId.size === 0) return next;
  return { ...next, coins: next.coins.map((coin) => {
    const before = coin.trader_stats ? undefined : byId.get(homeCoinKey(coin));
    if (!before?.trader_stats || before.coin_type !== coin.coin_type || before.activity.window !== coin.activity.window) return coin;
    const oldClock = sourceTime(old, coin)?.clock_ms;
    const nextClock = sourceTime(next, coin)?.clock_ms;
    if (typeof oldClock !== "number" || typeof nextClock !== "number") return coin;
    const asOfMs = before.traderStatsAsOfMs ?? oldClock;
    if (nextClock - asOfMs > TRADER_STATS_HOLD_MS) return coin;
    const stats = before.trader_stats;
    return { ...coin, traderStatsAsOfMs: asOfMs, trader_stats: stats.net_as_of_ms === undefined ? { ...stats, net_as_of_ms: before.activity.to_ms } : stats };
  }) };
}

export const marketReadPolicy = { retry: retryMarketRead, retryDelay: marketRetryDelay, gcTime: 30 * 60_000 };

/**
 * How far a sale has moved. A funded sale that misses its liquidity deadline is cancelled, so cancelled ranks above
 * funded; a cancelled sale never lists. Lifecycle is an open string: one Home does not know has no rank (null).
 */
const SALE_STAGE: Readonly<Record<string, number>> = { pending: 0, open: 1, funded: 2, cancelled: 3, migrated: 4 };
export const saleStage = (lifecycle: string): number | null => SALE_STAGE[lifecycle] ?? null;
/** Whether `next` is an earlier stage than `held`; a lifecycle with no rank is never earlier, so the newest stands. */
export const stepsBack = (next: string, held: string): boolean => {
  const [a, b] = [saleStage(next), saleStage(held)];
  return a !== null && b !== null && a < b;
};
const higher = (a: string, b: string): string => (BigInt(a) >= BigInt(b) ? a : b);

/**
 * Keep the furthest a sale's row has been seen across refreshes, so an older edge answer never steps it back: a row
 * never returns to an earlier known lifecycle (an unknown one is taken as read), and while the sale is open its raise and backer count only rise, each on its
 * own (the contract only adds commits while a sale is open). Once it has ended (funded, cancelled, listed) the newest
 * row stands as read, since refunds and claims may truly lower its figures.
 */
export function keepSaleProgress<T extends Readonly<{ coins: readonly HomeCoin[] }>>(old: unknown, next: T): T {
  const previous = old && typeof old === "object" && "coins" in old && Array.isArray(old.coins) ? old.coins as HomeCoin[] : [];
  const byId = new Map(previous.flatMap((coin) => (coin.presale_id === null ? [] : [[coin.presale_id, coin] as const])));
  return { ...next, coins: next.coins.map((coin) => {
    const before = coin.presale_id === null ? undefined : byId.get(coin.presale_id);
    if (!before) return coin;
    if (stepsBack(coin.lifecycle, before.lifecycle)) return before;
    if (coin.lifecycle !== "open" || before.lifecycle !== "open" || !coin.sale || !before.sale) return coin;
    return { ...coin, sale: {
      ...coin.sale,
      raised: higher(coin.sale.raised, before.sale.raised),
      participants: Math.max(coin.sale.participants, before.sale.participants),
    } };
  }) };
}
