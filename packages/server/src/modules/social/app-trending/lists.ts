import { z } from "zod";

import { errorLabel, observeMetric } from "@blast/core/lib/metrics.ts";
import type { RedisCommands } from "@blast/core/lib/redis.ts";
import { padCoinsPath } from "@blast/core/modules/launchpad-contract/pads.ts";
import { APP_PERP_VENUES, type AppPerpLines, type AppPerpMarket, type AppPerpVenue } from "@blast/core/modules/social/contracts/app-perps.ts";
import { APP_TRENDING_PADS, APP_TRENDING_ROWS, type AppTrending, type AppTrendingItem } from "@blast/core/modules/social/contracts/app-trending.ts";

import { outlivingRequest } from "../../../lib/request-work.ts";
import type { PerpsMarkets } from "../app-orders/perps/markets.ts";
import { within } from "../app-orders/perps/venue-limits.ts";
import { createReadCache } from "../read-cache.ts";
import { LARGE_COINS, placeSchema, rankedCoinsSchema, trendingOrder, type Place, type RankedCoin } from "./order.ts";

/**
 * The order is made once a minute for all servers and kept in the public cache's Redis for as long as somebody may still
 * read on in it. A page reads the figures of its 20 rows, and everybody who looks at it shares that read.
 */

const SECOND = 1_000;
/** Each minute has one order for each choice of launchpads. */
const ORDER_MS = 60 * SECOND;
/** How long a list can be read on. */
const KEEP_MS = 15 * 60 * SECOND;
/** While the next order is made, the last one serves this long. */
const ORDER_STALE_MS = 60 * SECOND;
const LOOK_MS = 5 * SECOND;
const PAGE_MS = 5 * SECOND;
const PAGES = 200;
/** Orders that this process remembers. They never change. */
const REMEMBERED = 40;
const COINS_PAGE = 100;
/** A row without its small line is better than a list that waits for one. */
const LINES_WAIT_MS = 300;
/** Every third quarter of an hour, so that a day has 32 points. */
const LINE_EVERY = 3;

const orderSchema = z.object({ made_ms: z.number().int().positive(), missing: z.array(z.enum(["coins", "perps"])), missing_venues: z.array(z.enum(APP_PERP_VENUES)), places: z.array(placeSchema) });
type Order = Readonly<z.infer<typeof orderSchema>>;
const isWhole = ({ missing, missing_venues: venues }: Order) => missing.length === 0 && venues.length === 0;

type Pads = readonly (typeof APP_TRENDING_PADS)[number][];
type Perps = Readonly<{ markets: readonly AppPerpMarket[]; missing: readonly AppPerpVenue[] }>;
const NO_PERPS: Perps = { markets: [], missing: [...APP_PERP_VENUES] };

/** The same launchpads have one name, in whatever order they come. */
const nameOf = (pads: Pads | null): string => (pads === null ? "all" : [...new Set(pads.map((pad) => APP_TRENDING_PADS.indexOf(pad)))].sort().join(""));
const padsOf = (name: string): string | null => (name === "all" ? null : [...name].map((place) => APP_TRENDING_PADS[Number(place)]!).join(","));

export type TrendingListsDependencies = Readonly<{
  /** The text of one answer of blast-infra, or an error. It has its own deadline. */
  readCoins: (path: string) => Promise<string>;
  /** Null while perps are off. */
  perps: () => Pick<PerpsMarkets, "list" | "heldList" | "lines"> | null;
  /** Without it a list can be read on only at the process that made it. */
  store: Readonly<{ redis: RedisCommands; namespace: string }> | null;
  now?: () => number;
}>;

const coinRowsSchema = z.object({ coins: z.array(z.looseObject({ launch_id: z.string(), coin_type: z.string(), windows: z.looseObject({ "24h": z.looseObject({ traders: z.number().int().nonnegative() }) }) })) });

function perpRow(market: AppPerpMarket, lines: Omit<AppPerpLines, "next_read_ms"> | null): AppTrendingItem {
  const { market_id, venue, symbol, name, logo_url, price_usd, stale, change_24h_bps, min_leverage, max_leverage, can_open, refusal } = market;
  const prices = lines?.lines.find((line) => line.market_id === market_id)?.prices_usd;
  // Counted from the end, so the newest point is always there.
  const first = prices ? (prices.length - 1) % LINE_EVERY : 0;
  const line = lines && prices ? { from_ms: lines.from_ms + first * lines.step_ms, step_ms: LINE_EVERY * lines.step_ms, prices_usd: prices.filter((_, point) => point % LINE_EVERY === first) } : null;
  return { kind: "perp", market_id, venue, symbol, name, logo_url, price_usd, stale, change_24h_bps, min_leverage, max_leverage, can_open, refusal, people_24h: null, line };
}

export function createTrendingLists({ readCoins, perps, store, now = Date.now }: TrendingListsDependencies) {
  const orders = createReadCache<Readonly<{ id: string; order: Order }>>(LOOK_MS, 16, now, { ms: ORDER_STALE_MS, label: "app_trending.order" });
  const pages = createReadCache<Pick<AppTrending, "items" | "missing">>(PAGE_MS, PAGES, now, { ms: PAGE_MS, label: "app_trending.page" });
  const remembered = new Map<string, Order>();
  const keyOf = (id: string) => `${store?.namespace}:app-trending:v1:${id}`;

  function remember(id: string, order: Order): Order {
    remembered.delete(id);
    remembered.set(id, order);
    if (remembered.size > REMEMBERED) remembered.delete(remembered.keys().next().value!);
    return order;
  }
  const failed = (step: string, error: unknown) => observeMetric("app_trending.store", { step, cause: errorLabel(error) });
  /** Null when nobody made it, or it is too old. */
  async function find(id: string): Promise<Order | null> {
    const found = remembered.get(id);
    if (found) return now() - found.made_ms < KEEP_MS ? found : null;
    if (!store) return null;
    try {
      const text = await store.redis.execute(["GET", keyOf(id)]);
      return typeof text === "string" ? remember(id, orderSchema.parse(JSON.parse(text))) : null;
    } catch (error) {
      failed("read", error);
      return null;
    }
  }
  /** The first one that is kept under its name is everybody's. */
  async function keep(id: string, order: Order): Promise<Order> {
    if (!store) return remember(id, order);
    try {
      if (await store.redis.execute(["SET", keyOf(id), JSON.stringify(order), "NX", "PX", String(KEEP_MS)]) === "OK") return remember(id, order);
    } catch (error) {
      failed("write", error);
      return remember(id, order);
    }
    return await find(id) ?? remember(id, order);
  }

  async function rankedCoins(ungraduated: string | null): Promise<RankedCoin[]> {
    const page = async (offset: number) => rankedCoinsSchema.parse(JSON.parse(await readCoins(padCoinsPath(new Map(Object.entries({
      sort: "volume", ...(ungraduated === null ? {} : { ungraduated }), limit: String(COINS_PAGE), offset: String(offset),
    }))))));
    const first = await page(0);
    if (first.next_offset === null) return first.coins;
    // Half of the list is better than none.
    const second = await page(first.next_offset).catch((error: unknown) => { observeMetric("app_trending.coins", { page: 2, cause: errorLabel(error) }); return null; });
    return [...first.coins, ...(second?.coins ?? [])];
  }
  async function allPerps(): Promise<Perps> {
    const open = perps();
    return open ? open.list().catch(() => NO_PERPS) : NO_PERPS;
  }
  async function make(name: string): Promise<Order> {
    const madeMs = now();
    const [coins, { markets, missing: venues }] = await Promise.all([
      rankedCoins(padsOf(name)).catch((error: unknown) => { observeMetric("app_trending.coins", { page: 1, cause: errorLabel(error) }); return null; }),
      allPerps(),
    ]);
    if (!coins && markets.length === 0) throw new Error("Neither coins nor perps can be read.");
    return {
      made_ms: madeMs, missing: [...(coins ? [] : ["coins" as const]), ...(markets.length > 0 ? [] : ["perps" as const])], missing_venues: [...venues],
      places: trendingOrder(coins ?? [], markets),
    };
  }
  /** This minute's order. When it would lack something, a whole one of the minute before is better. */
  async function newest(name: string): Promise<Readonly<{ id: string; order: Order }>> {
    const minute = Math.floor(now() / ORDER_MS);
    const [id, before] = [`${minute}.${name}`, `${minute - 1}.${name}`];
    const found = await find(id);
    if (found) return { id, order: found };
    const made = await make(name).catch((error: unknown) => error as Error);
    const isGood = !(made instanceof Error) && isWhole(made);
    const last = isGood ? null : await find(before);
    if (last && (made instanceof Error || isWhole(last))) return { id: before, order: last };
    if (made instanceof Error) throw made;
    return { id, order: await keep(id, made) };
  }

  async function coinRows(places: readonly Place[]): Promise<ReadonlyMap<string, AppTrendingItem>> {
    const types = [...new Set(places.flatMap((place) => ("coin" in place ? [place.coin] : [])))];
    if (types.length === 0) return new Map();
    const { coins } = coinRowsSchema.parse(JSON.parse(await readCoins(padCoinsPath(new Map([["coin_types", types.join(",")], ["line", "1"]])))));
    return new Map(coins.map((coin) => [coin.launch_id, { ...coin, kind: "coin", people_24h: coin.windows["24h"].traders }]));
  }
  async function perpRows(places: readonly Place[]): Promise<ReadonlyMap<string, AppTrendingItem>> {
    const open = perps();
    if (!open || !places.some((place) => "perp" in place)) return new Map();
    const [list, lines] = await Promise.all([open.heldList().then((held) => held ?? open.list()), within(LINES_WAIT_MS, open.lines()).catch(() => null)]);
    return new Map(list.markets.map((market) => [market.market_id, perpRow(market, lines)]));
  }
  /** A row that can't be read now is left out, and its half is named. */
  async function readPage(places: readonly Place[]): Promise<Pick<AppTrending, "items" | "missing">> {
    const [coins, markets] = await Promise.all([coinRows(places).catch((error: unknown) => { observeMetric("app_trending.coins", { page: 0, cause: errorLabel(error) }); return null; }), perpRows(places).catch(() => null)]);
    let [lacksCoins, lacksPerps] = [false, false];
    const items = places.flatMap((place): AppTrendingItem[] => {
      if ("large" in place) return [{ kind: "large_coin", ...LARGE_COINS.find(({ symbol }) => symbol === place.large)!, people_24h: null }];
      const row = "perp" in place ? markets?.get(place.perp) : coins?.get(place.launch);
      if (row) return [row];
      if ("perp" in place) lacksPerps = true;
      else lacksCoins = true;
      return [];
    });
    return { items, missing: [...(lacksCoins ? ["coins" as const] : []), ...(lacksPerps ? ["perps" as const] : [])] };
  }

  async function page(id: string, order: Order, from: number): Promise<Omit<AppTrending, "next_read_ms">> {
    const until = from + APP_TRENDING_ROWS;
    const { items, missing } = await pages.read(`${id}-${from}`, () => outlivingRequest(() => readPage(order.places.slice(from, until))));
    return {
      made_ms: order.made_ms, items, cursor: `${id}-${from}`, next_cursor: until < order.places.length ? `${id}-${until}` : null,
      missing: [...new Set([...order.missing, ...missing])], missing_venues: order.missing_venues,
    };
  }
  return Object.freeze({
    /** The first page of the newest order. */
    async first(pads: Pads | null) {
      const name = nameOf(pads);
      const { id, order } = await orders.read(name, () => outlivingRequest(() => newest(name)));
      return page(id, order, 0);
    },
    /** The page that a cursor names, or null when its list is too old. */
    async at(cursor: string) {
      const [id, from] = cursor.split("-") as [string, string];
      const order = await find(id);
      return order ? page(id, order, Number(from)) : null;
    },
  });
}
export type TrendingLists = ReturnType<typeof createTrendingLists>;
