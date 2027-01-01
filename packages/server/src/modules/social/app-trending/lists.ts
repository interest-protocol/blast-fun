import { createHmac } from "node:crypto";

import { z } from "zod";

import { errorLabel, observeMetric } from "@blast/core/lib/metrics.ts";
import type { RedisCommands } from "@blast/core/lib/redis.ts";
import { padCoinsPath } from "@blast/core/modules/launchpad-contract/pads.ts";
import { APP_PERP_VENUES, type AppPerpLines, type AppPerpMarket, type AppPerpVenue } from "@blast/core/modules/social/contracts/app-perps.ts";
import { APP_TRENDING_PADS, APP_TRENDING_ROWS, type AppTrending, type AppTrendingItem } from "@blast/core/modules/social/contracts/app-trending.ts";

import { outlivingRequest } from "../../../lib/request-work.ts";
import type { PadHomeTrending } from "../../launchpad-market/pad-home.ts";
import type { PerpsMarkets } from "../app-orders/perps/markets.ts";
import { atMost, isResting, restAfterFailure, sharedVenueRead, VenueRestingError, within } from "../app-orders/perps/venue-limits.ts";
import { createReadCache, SHARED_READ_TTL_MS, type SharedPublicRead } from "../read-cache.ts";
import { trendingPreloadKey } from "./preload.ts";
import type { ListedRow } from "./listed.ts";
import { MOST_PLACES, placeSchema, rankedCoinsSchema, trendingOrder, type Place, type RankedCoin } from "./order.ts";

/**
 * The order is made once a minute for all servers and kept in the public cache's Redis for as long as somebody may still
 * read on in it. An order's name has its signature, so a name never means two orders, whatever Redis does meanwhile. A page
 * reads the figures of its 20 rows, and everybody who looks at it shares that read.
 */

const SECOND = 1_000;
/** Each minute has one order for each choice of launchpads. */
const ORDER_MS = 60 * SECOND;
/** How long a list can be read on. */
const KEEP_MS = 15 * 60 * SECOND;
/** While the next order is made, the last one serves this long. */
const ORDER_STALE_MS = 60 * SECOND;
const LOOK_MS = 5 * SECOND;
/** Choices of launchpads: any of four, or all. */
const CHOICES = 16;
const PAGE_MS = 5 * SECOND;
const PAGES = 100;
/** Orders that this process remembers. They never change. */
const REMEMBERED = 40;
/** An order that lacks something serves everybody this long, and then the servers try again. */
const PART_MS = 20 * SECOND;
/** After a read failed, the next try waits this long. */
const REST_MS = 2 * SECOND;
/** The servers' clocks are never this far apart. */
const CLOCKS_MS = 10 * SECOND;
const COINS_PAGE = 100;
/** Reads of blast-infra that this process has under way, whatever lists people ask for. */
const COIN_READS = 8;
/**
 * How long each step waits. Together they stay under what a person waits (`route.ts`), so a slow half or a slow store never
 * takes the answer with it. What is late is kept for the next one who asks.
 */
const STORE_WAIT_MS = 300;
const ORDER_WAIT_MS = 700;
const ROWS_WAIT_MS = 500;
/** What is left of this after a page without its coins is for reading it once more without them. */
const ANSWER_MS = 2_500;
/** With no perps there is no other market to show. Allow a cold coin read more of the same request budget. */
const COINS_ONLY_WAIT_MS = 1_800;
/** A phone joining the first preload can use the rows from that ranking. Leave time to publish its cursor. */
const COLD_RANK_MS = ANSWER_MS - 150;
/** While new figures of the coins are read, the ones before serve this much longer, so nobody waits on a page that people look at. */
const ROWS_STALE_MS = 10 * SECOND;
/** Per-pad Home pages refresh every 15s. Allow one missed refresh for the 45-minute line slots only. */
const HOME_LINE_MS = 30 * SECOND;
const HOME_WAIT_MS = 100;
/** When new figures of the coins are late or can't be read, the last ones that this process saw serve this long. */
export const LAST_ROWS_MS = 60 * SECOND;
/** The prices of Blast's own list. */
const LISTED_MS = 10 * SECOND;
/** Coins whose last figures this process keeps, at about 4 KB each. */
const LAST_COINS = 1_000;
/** 100 coins and all perps are under 30 KB. */
const STORED_LENGTH = 128 * 1_024;
/** A row without its small line is better than a list that waits for one. */
const LINES_WAIT_MS = 300;
/** Every third quarter of an hour, so that a day has 32 points. */
const LINE_EVERY = 3;

const orderSchema = z.object({ missing: z.array(z.enum(["coins", "perps"])).max(2), missing_venues: z.array(z.enum(APP_PERP_VENUES)).max(APP_PERP_VENUES.length), places: z.array(placeSchema).max(MOST_PLACES) });
type Order = Readonly<z.infer<typeof orderSchema>>;
type Named = Readonly<{ id: string; order: Order }>;
/** What an order's name ends with. */
const SIGNATURE = /^\.[0-9a-f]{24}$/;
/** Nobody has this list any more. */
class ListGone extends Error {}
class PreloadSkipped extends VenueRestingError {}

type Pads = readonly (typeof APP_TRENDING_PADS)[number][];
type Perps = Readonly<{ markets: readonly AppPerpMarket[]; missing: readonly AppPerpVenue[] }>;
const NO_PERPS: Perps = { markets: [], missing: [...APP_PERP_VENUES] };

/** The same launchpads have one name, in whatever order they come. */
const nameOf = (pads: Pads | null): string => (pads === null ? "all" : [...new Set(pads.map((pad) => APP_TRENDING_PADS.indexOf(pad)))].sort().join(""));
const padsOf = (name: string): string | null => (name === "all" ? null : [...name].map((place) => APP_TRENDING_PADS[Number(place)]!).join(","));

export type TrendingListsDependencies = Readonly<{
  /** The text of one answer of blast-infra, or an error. It has its own deadline. */
  readCoins: (path: string, timeoutMs?: number) => Promise<string>;
  readHome?: PadHomeTrending | undefined;
  firstTypes: readonly string[];
  /** The coins of Blast's own list that have a price now. */
  readListed: () => Promise<readonly ListedRow[]>;
  /** Null while perps are off. */
  perps: () => Pick<PerpsMarkets, "list" | "heldList" | "lines"> | null;
  /** Without it a list can be read on only at the process that made it. */
  store: Readonly<{ redis: RedisCommands; namespace: string }> | null;
  /** Signs the names of the orders. */
  signingKey: string;
  /** One read for all servers. */
  shared: SharedPublicRead;
  now?: () => number;
}>;

const coinRowSchema = z.looseObject({ launch_id: z.string(), coin_type: z.string(), windows: z.looseObject({ "24h": z.looseObject({ traders: z.number().int().nonnegative() }) }) });
const coinRowsSchema = z.object({ coins: z.array(coinRowSchema) });
type CoinRows = Readonly<z.infer<typeof coinRowsSchema>>;
type CoinRow = CoinRows["coins"][number];
type HomeRows = Awaited<ReturnType<PadHomeTrending>>;

function perpRow(market: AppPerpMarket, lines: Omit<AppPerpLines, "next_read_ms"> | null): AppTrendingItem {
  const { market_id, venue, symbol, name, logo_url, price_usd, stale, change_24h_bps, min_leverage, max_leverage, can_open, refusal } = market;
  const prices = lines?.lines.find((line) => line.market_id === market_id)?.prices_usd;
  // Counted from the end, so the newest point is always there.
  const first = prices ? (prices.length - 1) % LINE_EVERY : 0;
  const line = lines && prices ? { from_ms: lines.from_ms + first * lines.step_ms, step_ms: LINE_EVERY * lines.step_ms, prices_usd: prices.filter((_, point) => point % LINE_EVERY === first) } : null;
  return { kind: "perp", market_id, venue, symbol, name, logo_url, price_usd, stale, change_24h_bps, min_leverage, max_leverage, can_open, refusal, people_24h: null, line };
}

export function createTrendingLists({ readCoins, readHome, readListed, firstTypes, perps, store, signingKey, shared, now = Date.now }: TrendingListsDependencies) {
  const orders = createReadCache<Named>(LOOK_MS, CHOICES, now, { ms: ORDER_STALE_MS, label: "app_trending.order", quiet: isResting });
  const ranks = createReadCache<readonly RankedCoin[]>(SHARED_READ_TTL_MS, CHOICES, now, { ms: SHARED_READ_TTL_MS, label: "app_trending.ranks", quiet: isResting });
  const rows = createReadCache<CoinRows>(PAGE_MS, PAGES, now, { ms: ROWS_STALE_MS, label: "app_trending.rows", quiet: isResting });
  const listed = createReadCache<readonly ListedRow[]>(LISTED_MS, 1, now, { ms: LAST_ROWS_MS - LISTED_MS, label: "app_trending.listed", quiet: isResting });
  const lastCoins = new Map<string, Readonly<{ ms: number; row: CoinRow }>>();
  // A follower may have the order and Home pages without ever having read the ranking itself.
  let lastHome: HomeRows = new Map();
  const lastOrders = new Map<string, Named>();
  /** What `found` has ready, for who can't wait. */
  const ready = new Map<string, Order>();
  function remember(id: string, order: Order): Order {
    ready.delete(id);
    ready.set(id, order);
    if (ready.size > REMEMBERED) ready.delete(ready.keys().next().value!);
    return order;
  }
  /** Whoever asks while the venues are read shares that read. The markets themselves are kept by the perps. */
  const venues = createReadCache<Perps>(0, 1, now);
  const rest = restAfterFailure(REST_MS, now);
  const preloadRest = restAfterFailure(REST_MS, now);
  const found = createReadCache<Order>(KEEP_MS, REMEMBERED, now);
  const coinless = createReadCache<Named>(KEEP_MS, REMEMBERED, now);
  const inTurn = atMost(COIN_READS, { venue: "blast_infra", kind: "trending" });
  const macKey = createHmac("sha256", signingKey).update("blast.app-trending").digest();
  /** `list`: the minute and the launchpads. */
  const nameOfOrder = (list: string, order: Order) => `${list}.${createHmac("sha256", macKey).update(`${list}\0${JSON.stringify(order)}`).digest("hex").slice(0, 24)}`;
  const minuteOf = (id: string) => Number(id.split(".")[0]) * ORDER_MS;
  // Keep the public missing flags honest. Only enabled sources count toward a complete order.
  const isWhole = ({ missing, missing_venues: venues }: Order) => perps() ? missing.length === 0 && venues.length === 0 : !missing.includes("coins");
  // Only the minute pointers depend on enabled markets. A cursor must still resolve across deployments.
  const keyOf = (what: "order" | "minute" | "part", name: string) => `${store?.namespace}:app-trending:v1:${what}:${what !== "order" && !perps() ? "coins:" : ""}${name}`;
  const failed = (step: string, error: unknown) => observeMetric("app_trending.store", { step, cause: errorLabel(error) });

  /** Throws `ListGone` when it is too old or nobody made it, and another error when Redis can't say. */
  async function find(id: string): Promise<Order> {
    const age = now() - minuteOf(id);
    if (age >= KEEP_MS || age < -CLOCKS_MS) throw new ListGone();
    return found.read(id, () => outlivingRequest(async () => {
      if (!store) throw new ListGone();
      const text = await store.redis.execute(["GET", keyOf("order", id)]).catch((error: unknown) => { failed("read", error); throw error; });
      if (typeof text !== "string" || text.length > STORED_LENGTH) throw new ListGone();
      const order = orderSchema.parse(JSON.parse(text));
      if (nameOfOrder(id.slice(0, id.lastIndexOf(".")), order) !== id) throw new ListGone();
      return remember(id, order);
    }));
  }
  async function stored(list: string, id: unknown, whole: boolean): Promise<Named | null> {
    if (typeof id !== "string" || !id.startsWith(`${list}.`) || !SIGNATURE.test(id.slice(list.length))) return null;
    const order = await find(id).catch(() => null);
    return order && isWhole(order) === whole ? { id, order } : null;
  }
  /** What everybody has: this minute's order, or else the whole one of the minute before and this minute's part. Nothing when the store is away or slow. */
  async function look(minute: number, name: string): Promise<Readonly<{ whole: Named | null; before: Named | null; part: Named | null }>> {
    const nothing = { whole: null, before: null, part: null };
    if (!store) return nothing;
    const [list, last] = [`${minute}.${name}`, `${minute - 1}.${name}`];
    const read = async () => {
      const ids = z.array(z.unknown()).length(3).parse(await store.redis.execute(["MGET", keyOf("minute", list), keyOf("minute", last), keyOf("part", list)]));
      const whole = await stored(list, ids[0], true);
      if (whole) return { ...nothing, whole };
      const [before, part] = await Promise.all([stored(last, ids[1], true), stored(list, ids[2], false)]);
      return { whole, before, part };
    };
    return within(STORE_WAIT_MS, read()).catch((error: unknown) => { failed("look", error); return nothing; });
  }
  /** With this an order can be read on at all servers. */
  async function save({ id, order }: Named): Promise<void> {
    await store?.redis.execute(["SET", keyOf("order", id), JSON.stringify(order), "PX", String(KEEP_MS)]);
  }
  async function name(list: string, order: Order): Promise<Named> {
    const named = { id: nameOfOrder(list, order), order };
    await found.read(named.id, async () => remember(named.id, order));
    return named;
  }
  /** Makes it everybody's, unless the minute has one already. Its name goes out only after the order itself is there. */
  async function publish(list: string, order: Order): Promise<Named> {
    const mine = await name(list, order);
    const [key, keepMs] = isWhole(order) ? [keyOf("minute", list), 3 * ORDER_MS] : [keyOf("part", list), PART_MS];
    const send = async () => {
      await save(mine);
      await store?.redis.execute(["SET", key, mine.id, "NX", "PX", String(keepMs)]);
    };
    await within(STORE_WAIT_MS, send()).catch((error: unknown) => failed("write", error));
    return mine;
  }
  const withoutCoins = ({ missing, missing_venues: venues, places }: Order): Order => ({ missing: [...new Set([...missing, "coins" as const])], missing_venues: venues, places: places.flatMap((place): Place[] => (!("coin" in place) ? [place] : place.listed ? [{ large: place.coin }] : [])) });
  /** The same order without the launchpads' coins, for while blast-infra can't give their rows. */
  const coinlessOf = ({ id, order }: Named) => coinless.read(id, (readAt) => outlivingRequest(async () => {
    const other = withoutCoins(order);
    const without = { id: nameOfOrder(id.slice(0, id.lastIndexOf(".")), other), order: other };
    await found.read(without.id, async () => other);
    // Whoever can't wait gets it only when all servers can read on in it.
    await within(STORE_WAIT_MS, save(without)).then(() => remember(without.id, other), (error: unknown) => {
      failed("write", error);
      // The next one who asks tries to store it again.
      readAt(now() - KEEP_MS);
    });
    return without;
  }));
  /** That one for who can't wait: whoever may wait has begun to store it. */
  function coinlessNow({ id, order }: Named): Named | null {
    const without = withoutCoins(order);
    const other = nameOfOrder(id.slice(0, id.lastIndexOf(".")), without);
    return ready.has(other) ? { id: other, order: without } : null;
  }

  /** One read of blast-infra for all servers. After a failed one it rests, and an answer that comes late is kept. */
  const coinsRead = <Value>(key: string, ttlMs: number, load: () => Promise<Value>, backoff = rest) => sharedVenueRead({ rest: backoff, shared, key, ttlMs, now, load: () => outlivingRequest(() => inTurn(load)) });
  /** One page, because coins move between the pages of a list. Whoever would come after these has very few dollars. */
  function rankedCoins(name: string, preload = false): Promise<readonly RankedCoin[]> {
    const ungraduated = padsOf(name);
    const path = padCoinsPath(new Map(Object.entries({ sort: "volume", ...(ungraduated === null ? {} : { ungraduated }), limit: String(COINS_PAGE) })));
    if (name === "all" && !perps()) {
      // The shared answer includes public rows so followers can also serve a page while its lines load.
      const read = coinsRead("app_trending.ranked_rows", SHARED_READ_TTL_MS, async () => {
        // The shared cache releases its writer lock on error. Keep one scheduled attempt per interval
        // across the fleet even then. Ordinary requests do not need a preload lease.
        if (preload && store) {
          const key = trendingPreloadKey(store.namespace);
          const acquired = await store.redis.execute(["SET", key, "1", "NX", "PX", String(SHARED_READ_TTL_MS)]).catch(() => null);
          if (acquired !== "OK") throw new PreloadSkipped("Another process has the preload turn.");
        }
        // A scheduled snapshot can take six seconds. Keep it inside the ten-second lease.
        const page = coinRowsSchema.parse(JSON.parse(await readCoins(path, preload ? 7_000 : undefined)));
        rankedCoinsSchema.parse(page);
        return page;
      }, preload ? preloadRest : rest);
      const load = async (readAt: (ms: number) => void) => {
        let started = now();
        const page = await read((ms) => { started = Math.min(started, ms); readAt(started); });
        rememberCoins(page.coins, started);
        return rankedCoinsSchema.parse(page).coins;
      };
      const ranking = ranks.read(name, load);
      // A phone can join the scheduled read before it learns there is no lease.
      return preload ? ranking : ranking.catch((error: unknown) => {
        if (error instanceof PreloadSkipped) return ranks.read(name, load);
        throw error;
      });
    }
    return ranks.read(name, coinsRead(`app_trending.coins:${name}`, SHARED_READ_TTL_MS, async () => {
      const started = now();
      const page: unknown = JSON.parse(await readCoins(path));
      const { coins } = rankedCoinsSchema.parse(page);
      // The ranking already has the public rows, without the price lines. Keep their original age while the lines load.
      if (!perps()) rememberCoins(coinRowsSchema.parse(page).coins, started);
      return coins;
    }));
  }
  /** The last ones serve for a minute while new ones are read, so nobody waits for them on a page that people look at. */
  const listedRows = (age?: (ms: number, readAtMs: number) => void) => listed.read("all", sharedVenueRead({ rest, shared, key: "app_trending.listed", ttlMs: LISTED_MS, now, load: () => outlivingRequest(readListed) }), age);
  /** Null when nobody could read them for a while. */
  const listedCoins = (waitMs: number): Promise<readonly ListedRow[] | null> => within(waitMs, listedRows()).catch((error: unknown) => {
    if (!isResting(error)) observeMetric("app_trending.coins", { step: "listed", cause: errorLabel(error) });
    return null;
  });
  const marketsOf = (open: Pick<PerpsMarkets, "list">) => venues.read("all", () => outlivingRequest(() => open.list()));
  async function allPerps(): Promise<Perps> {
    const open = perps();
    if (!open) return NO_PERPS;
    return within(ORDER_WAIT_MS, marketsOf(open)).catch(async () => await open.heldList() ?? NO_PERPS);
  }
  async function make(name: string, coinsWaitMs = COINS_ONLY_WAIT_MS): Promise<Order> {
    const [coins, { markets, missing: venues }, large] = await Promise.all([
      within(perps() ? ORDER_WAIT_MS : coinsWaitMs, rankedCoins(name)).catch((error: unknown) => { observeMetric("app_trending.coins", { step: "order", cause: errorLabel(error) }); return null; }),
      allPerps(),
      listedCoins(ORDER_WAIT_MS),
    ]);
    if (!coins && markets.length === 0) throw new Error("Neither coins nor perps can be read.");
    return {
      missing: [...(coins && large ? [] : ["coins" as const]), ...(markets.length > 0 ? [] : ["perps" as const])], missing_venues: [...venues],
      places: trendingOrder(coins ?? [], markets, (large ?? []).map(({ coin_type: type }) => type), firstTypes),
    };
  }
  /** Coins that come after their time still make the minute whole. A read that failed isn't tried again here: it rests. */
  const finishLate = (minute: number, name: string) => outlivingRequest(() => Promise.all([rankedCoins(name), listedRows()]).then(() => make(name)).then(async (order) => {
    if (isWhole(order)) await publish(`${minute}.${name}`, order);
  }).catch(() => undefined));
  /** This minute's order. While it would lack something, a whole one of the minute before is better. */
  async function newest(name: string, startedMs: number): Promise<Named> {
    const minute = Math.floor(now() / ORDER_MS);
    const first = await look(minute, name);
    if (first.whole) return first.whole;
    if (first.part) return first.before ?? first.part;
    const waitMs = store && name === "all" && !first.before
      ? Math.max(0, COLD_RANK_MS - (performance.now() - startedMs))
      : COINS_ONLY_WAIT_MS;
    const made = await make(name, waitMs).then((order) => publish(`${minute}.${name}`, order), (error: unknown) => error as Error);
    if (made instanceof Error || made.order.missing.includes("coins")) void finishLate(minute, name);
    // Another server may have been faster, or luckier.
    const { whole, before, part } = await look(minute, name);
    if (whole) return whole;
    if (!(made instanceof Error) && isWhole(made.order)) return made;
    const best = before ?? first.before ?? part ?? made;
    if (best instanceof Error) throw best;
    return best;
  }

  /** The last figures of these coins that this process saw, as far as they aren't too old. */
  function knownCoins(places: readonly Place[]): readonly CoinRow[] {
    return places.flatMap((place) => {
      const last = "launch" in place ? lastCoins.get(place.launch) : undefined;
      return last && now() - last.ms < LAST_ROWS_MS ? [last.row] : [];
    });
  }
  function rememberCoins(coins: readonly CoinRow[], ms: number): void {
    for (const row of coins) {
      if (ms < (lastCoins.get(row.launch_id)?.ms ?? 0)) continue;
      lastCoins.delete(row.launch_id);
      lastCoins.set(row.launch_id, { ms, row });
    }
    while (lastCoins.size > LAST_COINS) lastCoins.delete(lastCoins.keys().next().value!);
  }
  async function newCoins(places: readonly Place[], waitMs: number): Promise<readonly CoinRow[]> {
    const types = [...new Set(places.flatMap((place) => ("coin" in place ? [place.coin] : [])))].sort().join(",");
    if (types === "") return [];
    const path = padCoinsPath(new Map([["coin_types", types], ["line", "1"]]));
    const read = coinsRead(`app_trending.rows:${path}`, PAGE_MS, async () => coinRowsSchema.parse(JSON.parse(await readCoins(path))));
    const { coins } = await within(waitMs, rows.read(path, async (readAt) => {
      let ms = now();
      const seen = await read((earlier) => { ms = Math.min(ms, earlier); readAt(earlier); });
      rememberCoins(seen.coins, ms);
      return seen;
    }));
    return coins;
  }
  function homeRow(place: Extract<Place, { launch: string }>): CoinRow | null {
    const seen = lastHome.get(place.launch);
    if (!seen || seen.coin["coin_type"] !== place.coin || seen.coin.price_usd_line?.length !== 33 || now() - seen.readMs >= HOME_LINE_MS) return null;
    // Keep newer figures from the ranking, and never re-date either snapshot when borrowing its lines.
    const last = lastCoins.get(place.launch);
    const newer = last && last.ms > seen.readMs && last.row.coin_type === place.coin ? last : null;
    if (now() - (newer?.ms ?? seen.readMs) >= PAGE_MS + ROWS_STALE_MS) return null;
    if (!newer) return coinRowSchema.safeParse(seen.coin).data ?? null;
    const row = newer.row;
    if (Array.isArray(row["price_usd_line"]) && row["price_usd_line"].length === 33) return row;
    return { ...row, price_usd_line: seen.coin.price_usd_line, past_line: row["price"] === null ? null : seen.coin["past_line"] };
  }
  async function coinRows(places: readonly Place[], waitMs: number): Promise<ReadonlyMap<string, AppTrendingItem>> {
    const started = performance.now();
    const useHome = readHome && !perps();
    if (useHome && waitMs > 0 && places.some(place => "launch" in place)) {
      lastHome = await within(Math.min(waitMs, HOME_WAIT_MS), outlivingRequest(readHome)).catch(() => lastHome);
    }
    const coins: CoinRow[] = [];
    const missing: Place[] = [];
    for (const place of places) {
      if (!("launch" in place)) continue;
      const row = useHome && homeRow(place);
      if (row) coins.push(row);
      else missing.push(place);
    }
    if (missing.length) {
      const left = Math.max(0, waitMs - (performance.now() - started));
      const other = left === 0 ? knownCoins(missing) : await newCoins(missing, left).catch((error: unknown) => {
        if (!isResting(error)) observeMetric("app_trending.coins", { step: "rows", cause: errorLabel(error) });
        return knownCoins(missing);
      });
      coins.push(...other);
    }
    return new Map(coins.map((coin) => [coin.launch_id, { ...coin, kind: "coin", people_24h: coin.windows["24h"].traders }]));
  }
  async function perpRows(places: readonly Place[], waitMs: number): Promise<ReadonlyMap<string, AppTrendingItem>> {
    const open = perps();
    const asked = places.flatMap((place) => ("perp" in place ? [place.perp] : []));
    if (!open || asked.length === 0) return new Map();
    const lines = within(Math.min(waitMs, LINES_WAIT_MS), open.lines()).catch(() => null);
    const held = await open.heldList();
    const hasAll = held !== null && asked.every((id) => held.markets.some((market) => market.market_id === id));
    // It is asked in either case, so the markets of a page that people look at never get too old. The perps decide when they really read.
    const fresh = marketsOf(open);
    fresh.catch(() => undefined);
    const list = hasAll || waitMs === 0 ? held : await within(waitMs, fresh).catch(() => open.heldList());
    const drawn = await lines;
    return new Map((list?.markets ?? []).map((market) => [market.market_id, perpRow(market, drawn)]));
  }
  /** Each read of new figures gets `waitMs`; with 0 only what this process has already. A row that can't be read is left out, and its half is named. */
  async function readPage(places: readonly Place[], waitMs: number): Promise<Pick<AppTrending, "items" | "missing" | "missing_venues">> {
    const [coins, markets, large] = await Promise.all([
      coinRows(places, waitMs), perpRows(places, waitMs).catch(() => null), places.some((place) => "large" in place) ? listedCoins(waitMs) : null,
    ]);
    let lacksCoins = false;
    const venues = new Set<AppPerpVenue>();
    const items = places.flatMap((place): AppTrendingItem[] => {
      const row = "perp" in place ? markets?.get(place.perp) : "large" in place ? large?.find(({ coin_type: type }) => type === place.large) : coins.get(place.launch);
      if (row) return [row];
      if ("perp" in place) venues.add(place.perp.split(":")[0] as AppPerpVenue);
      else lacksCoins = true;
      return [];
    });
    return { items, missing: [...(lacksCoins ? ["coins" as const] : []), ...(venues.size > 0 ? ["perps" as const] : [])], missing_venues: [...venues] };
  }

  async function page({ id, order }: Named, from: number, waitMs: number): Promise<Omit<AppTrending, "next_read_ms">> {
    const until = from + APP_TRENDING_ROWS;
    const { items, missing, missing_venues: venues } = await readPage(order.places.slice(from, until), waitMs);
    return {
      made_ms: minuteOf(id), items, cursor: `${id}-${from}`, next_cursor: until < order.places.length ? `${id}-${until}` : null,
      missing: [...new Set([...order.missing, ...missing])], missing_venues: [...new Set([...order.missing_venues, ...venues])],
    };
  }

  /** While none of its coins can be shown, a list begins with what can. */
  async function firstPage(named: Named, waitMs: number, startedMs = 0) {
    const shown = await page(named, 0, waitMs);
    const lacksCoins = named.order.places.slice(0, APP_TRENDING_ROWS).some((place) => "coin" in place) && !shown.items.some(({ kind }) => kind === "coin");
    if (lacksCoins && !perps()) throw new Error("No ranked coins are ready.");
    const without = !lacksCoins ? null : waitMs === 0 ? coinlessNow(named) : await coinlessOf(named);
    if (lacksCoins && !without) throw new Error("The list without its coins isn't ready.");
    const chosen = without ? await page(without, 0, Math.min(waitMs, Math.max(0, ANSWER_MS - (performance.now() - startedMs)))) : shown;
    // Large coins alone aren't what people trade.
    if (chosen.missing.length === 2 && chosen.items.every(({ kind }) => kind === "large_coin")) throw new Error("Neither coins nor perps can be read.");
    return chosen;
  }
  const knownOrder = (id: string) => (now() - minuteOf(id) < KEEP_MS ? ready.get(id) ?? null : null);
  /** Null when its list is gone. */
  async function pageAt(cursor: string, waitMs: number) {
    const [id, place] = cursor.split("-") as [string, string];
    const order = waitMs === 0 ? knownOrder(id) : await find(id).catch((error: unknown) => { if (error instanceof ListGone) return null; throw error; });
    return order && Number(place) < order.places.length ? page({ id, order }, Number(place), waitMs) : null;
  }
  return Object.freeze({
    /** The existing shared ten-second cache coalesces these reads with ordinary requests. */
    async keepReady(): Promise<void> {
      if (!store || perps()) return;
      await rankedCoins("all", true).catch((error: unknown) => {
        if (!isResting(error)) observeMetric("app_trending.coins", { step: "preload", cause: errorLabel(error) });
      });
    },
    /** The large coins as a page would show them, and when they were read. Asked on a clock, they are there before somebody looks. */
    async largeCoins(): Promise<Readonly<{ value: readonly ListedRow[]; readAtMs: number }>> {
      let readAtMs = now();
      const value = await listedRows((_ms, at) => { readAtMs = at; });
      return { value, readAtMs };
    },
    /** The first page of the newest order. */
    async first(pads: Pads | null) {
      const startedMs = performance.now();
      const name = nameOf(pads);
      const named = await orders.read(name, () => outlivingRequest(() => rest(`order:${name}`, () => newest(name, startedMs))()));
      lastOrders.set(name, named);
      const cold = !perps() && knownCoins(named.order.places.slice(0, APP_TRENDING_ROWS)).length === 0;
      const left = Math.max(0, ANSWER_MS - (performance.now() - startedMs));
      return firstPage(named, Math.min(cold ? COINS_ONLY_WAIT_MS : ROWS_WAIT_MS, left), startedMs);
    },
    /** The page that a cursor names, or null when its list is gone. */
    at: (cursor: string) => pageAt(cursor, perps() ? ROWS_WAIT_MS : COINS_ONLY_WAIT_MS),
    /** The same two for when nobody else may wait: what is here already. Null when that is nothing. */
    async firstNow(pads: Pads | null) {
      const named = lastOrders.get(nameOf(pads));
      return named && now() - minuteOf(named.id) < 3 * ORDER_MS ? firstPage(named, 0) : null;
    },
    atNow: (cursor: string) => pageAt(cursor, 0),
  });
}
export type TrendingLists = ReturnType<typeof createTrendingLists>;
