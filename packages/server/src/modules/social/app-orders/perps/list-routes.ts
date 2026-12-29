import { LRUCache } from "lru-cache";

import { routeParams } from "@blast/core/modules/backend-api/route-path.ts";
import {
  APP_FUNDING_DAYS, APP_PERPS_BOOK_PATH, APP_PERPS_FUNDING_PATH, APP_PERPS_MARKET_FUNDING_PATH, APP_PERPS_ORDER_HISTORY_PATH, APP_PERPS_WAITING_PATH,
  appBookLevelsSchema, appFundingRangeSchema, appPerpsCursorSchema, appPerpsMarketIdSchema, type AppMarketFunding,
} from "@blast/core/modules/social/contracts/app-perps-orders.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";

import { createReadCache } from "../../read-cache.ts";
import type { SocialRequestContext, SocialRouteKit } from "../../route-kit/route.ts";
import { socialParameter, socialSingle } from "../../route-kit/validation.ts";
import type { AftermathApi, Book } from "./aftermath/api.ts";
import type { SharedRef } from "@blast/core/modules/perps/aftermath/contract.ts";
import { bookView, fundingView, marketFundingView, orderEventsView, waitingOrderId, waitingOrdersView, type OrderOnChain } from "./aftermath/lists.ts";
import type { OrdersOfMarket } from "./aftermath/order-details.ts";
import { clientNumber } from "./aftermath/waiting-orders.ts";

const SECOND = 1_000;
const DAY = 86_400 * SECOND;
/** Everyone who looks at a market shares one read. After a failed one the last book serves for this long. */
const BOOK_MS = SECOND;
const BOOK_STALE_MS = 4 * SECOND;
const PRICE_MS = 5 * SECOND;
/** A rate comes once an hour. */
const RATES_MS = 5 * 60 * SECOND;
const MARKETS = 200;
const LEVELS = 20;

/** What the lists need to know from Aftermath and from the app's own markets, accounts and orders. */
export type PerpsVenue = Readonly<{
  api: AftermathApi;
  /** The caller's Aftermath account number, or null before the first trade. */
  accountOf: (context: SocialRequestContext) => Promise<bigint | null>;
  /** A market in the app's own list. */
  market: (marketId: string) => Promise<Readonly<{ symbol: string; clearingHouse: SharedRef }> | null>;
  orderDetails: (markets: readonly OrdersOfMarket[], signal: AbortSignal) => Promise<ReadonlyMap<string, OrderOnChain>>;
  /** Ids of the caller's app orders that may still wait. */
  limitOrderIds: (context: SocialRequestContext) => Promise<readonly string[]>;
}>;
export type PerpsListDependencies = Readonly<{
  kit: SocialRouteKit;
  /** Null while perps are off. */
  venue: () => PerpsVenue | null;
  now?: () => number;
}>;

/** What a trader looks up around perps. None of these calls can move anything. */
export function createPerpsListRoutes({ kit, venue, now = Date.now }: PerpsListDependencies) {
  const books = createReadCache<Book>(BOOK_MS, MARKETS, now, { ms: BOOK_STALE_MS, label: "app_perps.book" });
  const prices = createReadCache<number | undefined>(PRICE_MS, MARKETS, now);
  const rates = createReadCache<AppMarketFunding>(RATES_MS, MARKETS * 3, now);
  // An order's end and kind never change, so each is read once.
  const details = new LRUCache<string, OrderOnChain>({ max: 10_000 });

  const route = (path: string, handler: (context: SocialRequestContext, venue: PerpsVenue) => Promise<unknown>) =>
    kit.route({ name: `GET ${path}`, auth: "account", account: "required", bucket: "social_app_perps", cache: "private" }, async (context) => {
      const open = venue();
      if (!open) throw new SocialRouteError("service_unavailable");
      return context.json(await handler(context, open));
    });

  const query = (context: SocialRequestContext, name: string) => socialSingle(new URL(context.request.url).searchParams, name);
  function cursorOf(context: SocialRequestContext): number | null {
    const text = query(context, "cursor");
    return text === null ? null : Number(socialParameter(appPerpsCursorSchema, text, "cursor"));
  }

  async function marketOf({ market }: PerpsVenue, context: SocialRequestContext, path: typeof APP_PERPS_BOOK_PATH | typeof APP_PERPS_MARKET_FUNDING_PATH): Promise<string> {
    const text = socialParameter(appPerpsMarketIdSchema, routeParams<typeof path>(path, new URL(context.request.url).pathname)?.market_id, "market_id");
    const id = text.slice(text.indexOf(":") + 1);
    // Only our own list reaches the venue, so nobody can make us ask for made-up markets.
    if (!await market(id)) throw new SocialRouteError("not_found");
    return id;
  }

  async function symbols({ market }: PerpsVenue, ids: Iterable<string>): Promise<(marketId: string) => string> {
    const found = new Map(await Promise.all([...new Set(ids)].map(async (id) => [id, (await market(id))?.symbol] as const)));
    // An account can hold something in a market that the app doesn't list.
    return (id) => found.get(id) ?? "?";
  }

  async function detailsOf({ orderDetails }: PerpsVenue, asked: readonly OrdersOfMarket[], signal: AbortSignal): Promise<ReadonlyMap<string, OrderOnChain>> {
    const fresh = asked.map((each) => ({ ...each, numbers: each.numbers.filter((number) => !details.has(waitingOrderId(each.marketId, number))) }))
      .filter(({ numbers }) => numbers.length > 0);
    const read = fresh.length > 0 ? await orderDetails(fresh, signal) : new Map<string, OrderOnChain>();
    for (const [id, detail] of read) details.set(id, detail);
    return new Map(asked.flatMap(({ marketId, numbers }) => numbers.flatMap((number) => {
      const id = waitingOrderId(marketId, number);
      const detail = read.get(id) ?? details.get(id);
      return detail ? [[id, detail] as const] : [];
    })));
  }

  return Object.freeze({
    waiting: route(APP_PERPS_WAITING_PATH, async (context, venue) => {
      const { api, accountOf, market, limitOrderIds } = venue;
      const { signal } = context.request;
      const account = await accountOf(context);
      const entries = account === null ? [] : await api.markets(account);
      const open = entries.filter(({ pendingOrders }) => pendingOrders.length > 0);
      const priced = open.filter(({ baseAssetAmount }) => baseAssetAmount !== 0);
      const [onChain, marks, own, symbolOf] = await Promise.all([
        Promise.all(open.map(async ({ marketId, pendingOrders }) => {
          const known = await market(marketId);
          return known ? [{ marketId, clearingHouse: known.clearingHouse, numbers: pendingOrders.map(({ orderId }) => orderId) }] : [];
        })).then((asked) => detailsOf(venue, asked.flat(), signal)),
        Promise.all(priced.map(async ({ marketId }) => [marketId, await prices.read(marketId, async () => (await api.markPrices([marketId])).get(marketId))] as const)),
        open.length > 0 ? limitOrderIds(context) : [],
        symbols(venue, open.map(({ marketId }) => marketId)),
      ]);
      const mine = new Map(own.map((orderId) => [String(clientNumber(orderId)), orderId]));
      return waitingOrdersView({
        entries, onChain, symbolOf, nowMs: now(), ownOrderOf: (number) => mine.get(number) ?? null,
        markPrices: new Map(marks.flatMap(([id, price]) => (price === undefined ? [] : [[id, price] as const]))),
      });
    }),
    history: route(APP_PERPS_ORDER_HISTORY_PATH, async (context, venue) => {
      const { api, accountOf } = venue;
      const before = cursorOf(context);
      const account = await accountOf(context);
      const page = account === null ? { rows: [], next: null } : await api.orderEvents(account, before, context.request.signal);
      return orderEventsView(page, await symbols(venue, page.rows.map(({ marketId }) => marketId)));
    }),
    funding: route(APP_PERPS_FUNDING_PATH, async (context, venue) => {
      const { api, accountOf } = venue;
      const before = cursorOf(context);
      const account = await accountOf(context);
      const page = account === null ? { rows: [], next: null } : await api.fundingPayments(account, before, context.request.signal);
      return fundingView(page, await symbols(venue, page.rows.map(({ marketId }) => marketId)));
    }),
    marketFunding: route(APP_PERPS_MARKET_FUNDING_PATH, async (context, venue) => {
      const range = socialParameter(appFundingRangeSchema, query(context, "range") ?? "1d", "range");
      const id = await marketOf(venue, context, APP_PERPS_MARKET_FUNDING_PATH);
      return rates.read(`${id}:${range}`, async () => {
        const to = now();
        const from = to - APP_FUNDING_DAYS[range] * DAY;
        return marketFundingView(...await Promise.all([venue.api.marketFunding(id, from, to), venue.api.candles(id, "1h", from - DAY, to)]));
      });
    }),
    book: route(APP_PERPS_BOOK_PATH, async (context, venue) => {
      const levels = socialParameter(appBookLevelsSchema, query(context, "levels") ?? LEVELS, "levels");
      const id = await marketOf(venue, context, APP_PERPS_BOOK_PATH);
      let atMs = now();
      const book = await books.read(id, () => venue.api.book(id), (_age, readAtMs) => { atMs = readAtMs; });
      return bookView(id, book, atMs, levels);
    }),
  });
}

export type PerpsListRoutes = ReturnType<typeof createPerpsListRoutes>;
