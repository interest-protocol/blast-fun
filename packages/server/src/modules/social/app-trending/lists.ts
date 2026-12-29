import { createHmac } from "node:crypto";

import { z } from "zod";

import { errorLabel, observeMetric } from "@blast/core/lib/metrics.ts";
import type { RedisCommands } from "@blast/core/lib/redis.ts";
import { padCoinsPath } from "@blast/core/modules/launchpad-contract/pads.ts";
import { APP_PERP_VENUES, type AppPerpLines, type AppPerpMarket, type AppPerpVenue } from "@blast/core/modules/social/contracts/app-perps.ts";
import { APP_TRENDING_PADS, APP_TRENDING_ROWS, type AppTrending, type AppTrendingItem } from "@blast/core/modules/social/contracts/app-trending.ts";

import { outlivingRequest } from "../../../lib/request-work.ts";
import type { PerpsMarkets } from "../app-orders/perps/markets.ts";
import { atMost, within } from "../app-orders/perps/venue-limits.ts";
import { createReadCache, sharedLoad, SHARED_READ_TTL_MS, type SharedPublicRead } from "../read-cache.ts";
import { LARGE_COINS, MOST_PLACES, placeSchema, rankedCoinsSchema, trendingOrder, type Place, type RankedCoin } from "./order.ts";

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
const PAGE_MS = 5 * SECOND;
const PAGES = 200;
/** Orders that this process remembers. They never change. */
const REMEMBERED = 40;
/** An order that lacks something serves everybody this long, and then the servers try again. */
const PART_MS = 20 * SECOND;
/** When nothing could be read, the next try waits this long. */
const REST_MS = 2 * SECOND;
/** The servers' clocks are never this far apart. */
const CLOCKS_MS = 10 * SECOND;
const COINS_PAGE = 100;
/** Reads of blast-infra that this process has under way, whatever lists people ask for. */
const COIN_READS = 8;
/** Together under what a person waits, so a half that is slow still leaves time for the other one. What is late is there for the next one. */
const ORDER_WAIT_MS = 900;
const ROWS_WAIT_MS = 700;
/** 100 coins and all perps are under 30 KB. */
const STORED_LENGTH = 128 * 1_024;
/** A row without its small line is better than a list that waits for one. */
const LINES_WAIT_MS = 300;
/** Every third quarter of an hour, so that a day has 32 points. */
const LINE_EVERY = 3;

const orderSchema = z.object({ missing: z.array(z.enum(["coins", "perps"])).max(2), missing_venues: z.array(z.enum(APP_PERP_VENUES)).max(APP_PERP_VENUES.length), places: z.array(placeSchema).max(MOST_PLACES) });
type Order = Readonly<z.infer<typeof orderSchema>>;
type Named = Readonly<{ id: string; order: Order }>;
const isWhole = ({ missing, missing_venues: venues }: Order) => missing.length === 0 && venues.length === 0;
/** Nobody has this list any more. */
class ListGone extends Error {}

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
  /** Signs the names of the orders. */
  signingKey: string;
  /** One read for all servers. */
  shared: SharedPublicRead;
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

export function createTrendingLists({ readCoins, perps, store, signingKey, shared, now = Date.now }: TrendingListsDependencies) {
  const orders = createReadCache<Named>(LOOK_MS, 16, now, { ms: ORDER_STALE_MS, label: "app_trending.order" });
  const pages = createReadCache<Pick<AppTrending, "items" | "missing" | "missing_venues">>(PAGE_MS, PAGES, now, { ms: PAGE_MS, label: "app_trending.page" });
  const found = createReadCache<Order>(KEEP_MS, REMEMBERED, now);
  const coinless = createReadCache<Named>(KEEP_MS, REMEMBERED, now);
  const inTurn = atMost(COIN_READS, { venue: "blast_infra", kind: "trending" });
  const macKey = createHmac("sha256", signingKey).update("blast.app-trending").digest();
  /** `list`: the minute and the launchpads. */
  const nameOfOrder = (list: string, order: Order) => `${list}.${createHmac("sha256", macKey).update(`${list}\0${JSON.stringify(order)}`).digest("hex").slice(0, 24)}`;
  const minuteOf = (id: string) => Number(id.split(".")[0]) * ORDER_MS;
  const keyOf = (what: "order" | "minute" | "part", name: string) => `${store?.namespace}:app-trending:v1:${what}:${name}`;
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
      return order;
    }));
  }
  /** The order that everybody has for this minute: the whole one, or for now one that lacks something. Null when there is none, or Redis can't say. */
  async function ofMinute(list: string, what: "minute" | "part" = "minute"): Promise<Named | null> {
    if (!store) return null;
    try {
      const id = await store.redis.execute(["GET", keyOf(what, list)]);
      if (typeof id !== "string" || !id.startsWith(`${list}.`)) return null;
      const order = await find(id);
      return isWhole(order) === (what === "minute") ? { id, order } : null;
    } catch (error) {
      failed("minute", error);
      return null;
    }
  }
  /** With this an order can be read on at all servers. */
  async function name(list: string, order: Order): Promise<Named> {
    const named = { id: nameOfOrder(list, order), order };
    await found.read(named.id, async () => order);
    await store?.redis.execute(["SET", keyOf("order", named.id), JSON.stringify(order), "PX", String(KEEP_MS)]).catch((error: unknown) => failed("write", error));
    return named;
  }
  /** The first whole order of a minute stays the minute's, and is better than one that lacks something. */
  async function publish(list: string, order: Order): Promise<Named> {
    const mine = await name(list, order);
    if (!store) return mine;
    const what = isWhole(order) ? "minute" : "part";
    try {
      const isFirst = await store.redis.execute(["SET", keyOf(what, list), mine.id, "NX", "PX", String(what === "minute" ? 3 * ORDER_MS : PART_MS)]) === "OK";
      if (what === "minute" && isFirst) return mine;
    } catch (error) {
      failed("write", error);
      return mine;
    }
    return await ofMinute(list) ?? await ofMinute(list, "part") ?? mine;
  }
  /** The same order without the coins, for while blast-infra can't give their rows. */
  const withoutCoins = ({ id, order }: Named) => coinless.read(id, () => outlivingRequest(() => name(id.slice(0, id.lastIndexOf(".")), {
    missing: [...new Set([...order.missing, "coins" as const])], missing_venues: order.missing_venues, places: order.places.filter((place) => !("coin" in place)),
  })));

  /** One read, because coins move between the pages of a list. Whoever would come after these has very few dollars. */
  async function rankedCoins(name: string): Promise<readonly RankedCoin[]> {
    const ungraduated = padsOf(name);
    const path = padCoinsPath(new Map(Object.entries({ sort: "volume", ...(ungraduated === null ? {} : { ungraduated }), limit: String(COINS_PAGE) })));
    return rankedCoinsSchema.parse(JSON.parse(await inTurn(() => readCoins(path)))).coins;
  }
  async function allPerps(): Promise<Perps> {
    const open = perps();
    if (!open) return NO_PERPS;
    return within(ORDER_WAIT_MS, open.list()).catch(async () => await open.heldList() ?? NO_PERPS);
  }
  async function make(name: string): Promise<Order> {
    const [coins, { markets, missing: venues }] = await Promise.all([
      within(ORDER_WAIT_MS, shared(`app_trending.coins:${name}`, () => outlivingRequest(() => rankedCoins(name)), SHARED_READ_TTL_MS)).catch((error: unknown) => { observeMetric("app_trending.coins", { step: "order", cause: errorLabel(error) }); return null; }),
      allPerps(),
    ]);
    if (!coins && markets.length === 0) throw new Error("Neither coins nor perps can be read.");
    return {
      missing: [...(coins ? [] : ["coins" as const]), ...(markets.length > 0 ? [] : ["perps" as const])], missing_venues: [...venues],
      places: trendingOrder(coins ?? [], markets),
    };
  }
  /** This minute's order. While it would lack something, a whole one of the minute before is better. */
  async function newest(name: string): Promise<Named> {
    const minute = Math.floor(now() / ORDER_MS);
    const [list, before] = [`${minute}.${name}`, `${minute - 1}.${name}`];
    const known = await ofMinute(list);
    if (known) return known;
    const part = await ofMinute(list, "part");
    if (part) return await ofMinute(before) ?? part;
    const made = await make(name).catch((error: unknown) => error as Error);
    if (!(made instanceof Error)) {
      const kept = await publish(list, made);
      return isWhole(kept.order) ? kept : await ofMinute(before) ?? kept;
    }
    const last = await ofMinute(before);
    if (last) return last;
    throw made;
  }

  async function coinRows(places: readonly Place[], readAt: (ms: number) => void): Promise<ReadonlyMap<string, AppTrendingItem>> {
    const types = [...new Set(places.flatMap((place) => ("coin" in place ? [place.coin] : [])))].sort().join(",");
    if (types === "") return new Map();
    const path = padCoinsPath(new Map([["coin_types", types], ["line", "1"]]));
    const load = sharedLoad(shared, `app_trending.rows:${path}`, () => outlivingRequest(async () => coinRowsSchema.parse(JSON.parse(await inTurn(() => readCoins(path))))), now, PAGE_MS);
    const { coins } = await within(ROWS_WAIT_MS, load(readAt));
    return new Map(coins.map((coin) => [coin.launch_id, { ...coin, kind: "coin", people_24h: coin.windows["24h"].traders }]));
  }
  async function perpRows(places: readonly Place[]): Promise<ReadonlyMap<string, AppTrendingItem>> {
    const open = perps();
    const asked = places.flatMap((place) => ("perp" in place ? [place.perp] : []));
    if (!open || asked.length === 0) return new Map();
    const lines = within(LINES_WAIT_MS, open.lines()).catch(() => null);
    const held = await open.heldList();
    const hasAll = held !== null && asked.every((id) => held.markets.some((market) => market.market_id === id));
    const list = hasAll ? held : await within(ROWS_WAIT_MS, open.list()).catch(() => open.heldList());
    const drawn = await lines;
    return new Map((list?.markets ?? []).map((market) => [market.market_id, perpRow(market, drawn)]));
  }
  /** A row that can't be read now is left out, and its half is named. */
  async function readPage(places: readonly Place[], readAt: (ms: number) => void): Promise<Pick<AppTrending, "items" | "missing" | "missing_venues">> {
    const [coins, markets] = await Promise.all([coinRows(places, readAt).catch((error: unknown) => { observeMetric("app_trending.coins", { step: "rows", cause: errorLabel(error) }); return null; }), perpRows(places).catch(() => null)]);
    let lacksCoins = false;
    const venues = new Set<AppPerpVenue>();
    const items = places.flatMap((place): AppTrendingItem[] => {
      if ("large" in place) return [{ kind: "large_coin", ...LARGE_COINS.find(({ symbol }) => symbol === place.large)!, people_24h: null }];
      const row = "perp" in place ? markets?.get(place.perp) : coins?.get(place.launch);
      if (row) return [row];
      if ("perp" in place) venues.add(place.perp.split(":")[0] as AppPerpVenue);
      else lacksCoins = true;
      return [];
    });
    return { items, missing: [...(lacksCoins ? ["coins" as const] : []), ...(venues.size > 0 ? ["perps" as const] : [])], missing_venues: [...venues] };
  }

  async function page({ id, order }: Named, from: number): Promise<Omit<AppTrending, "next_read_ms">> {
    const until = from + APP_TRENDING_ROWS;
    const { items, missing, missing_venues: venues } = await pages.read(`${id}-${from}`, (readAt) => outlivingRequest(() => readPage(order.places.slice(from, until), readAt)));
    return {
      made_ms: minuteOf(id), items, cursor: `${id}-${from}`, next_cursor: until < order.places.length ? `${id}-${until}` : null,
      missing: [...new Set([...order.missing, ...missing])], missing_venues: [...new Set([...order.missing_venues, ...venues])],
    };
  }

  const restUntilMs = new Map<string, number>();
  return Object.freeze({
    /** The first page of the newest order. */
    async first(pads: Pads | null) {
      const name = nameOf(pads);
      const named = await orders.read(name, (readAt) => outlivingRequest(async () => {
        if (now() < (restUntilMs.get(name) ?? 0)) throw new Error("Nothing could be read a moment ago.");
        try {
          const order = await newest(name);
          // One that lacks something is never reused for longer than it is everybody's.
          if (!isWhole(order.order)) readAt(now() - (LOOK_MS + ORDER_STALE_MS - PART_MS));
          return order;
        } catch (error) {
          restUntilMs.set(name, now() + REST_MS);
          throw error;
        }
      }));
      const shown = await page(named, 0);
      const chosen = shown.missing.includes("coins") && named.order.places.some((place) => "coin" in place) ? await page(await withoutCoins(named), 0) : shown;
      if (chosen.missing.length === 2) throw new Error("Neither coins nor perps can be read.");
      return chosen;
    },
    /** The page that a cursor names, or null when its list is gone. */
    async at(cursor: string) {
      const [id, place] = cursor.split("-") as [string, string];
      const order = await find(id).catch((error: unknown) => { if (error instanceof ListGone) return null; throw error; });
      return order && Number(place) < order.places.length ? page({ id, order }, Number(place)) : null;
    },
  });
}
export type TrendingLists = ReturnType<typeof createTrendingLists>;
