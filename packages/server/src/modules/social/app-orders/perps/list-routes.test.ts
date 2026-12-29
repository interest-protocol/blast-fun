import assert from "node:assert/strict";
import test from "node:test";

import type { SocialRequestContext, SocialRouteKit } from "../../route-kit/route.ts";
import type { AftermathApi, MarketEntry } from "./aftermath/api.ts";
import { waitingOrderId } from "./aftermath/lists.ts";
import { clientNumber } from "./aftermath/waiting-orders.ts";
import { createPerpsListRoutes, type PerpsListRoutes, type PerpsVenue } from "./list-routes.ts";

const MARKET = `0x${"a9".repeat(32)}`;
const NUMBER = 5n;
const BASE = "https://blast.fun/api/social/app/perps";
const entry: MarketEntry = {
  marketId: MARKET, collateralUsd: 30, baseAssetAmount: 200, bidsQuantity: 0, asksQuantity: 300, leverage: 5,
  pendingOrders: [{ orderId: NUMBER, currentSize: 1n, initialSize: 1n }],
};
const kit = { route: (_spec: unknown, handler: (context: SocialRequestContext) => Promise<Response>) => (request: Request) => handler({ request, json: (body: unknown) => Response.json(body) } as SocialRequestContext) } as unknown as SocialRouteKit;

function world(change: Partial<PerpsVenue> | null = {}) {
  const asked: string[] = [];
  const say = <Value>(name: string, value: Value) => async () => { asked.push(name); return value; };
  let ms = 1_798_415_066_160;
  const api = {
    markets: say("markets", [entry]), markPrices: say("prices", new Map([[MARKET, 0.5]])), orderEvents: say("history", { rows: [], next: null }),
    fundingPayments: say("funding", { rows: [], next: null }), marketFunding: say("rates", []), candles: say("candles", []), book: say("book", { bids: [{ price: 1, size: 1 }], asks: [] }),
  } as unknown as AftermathApi;
  const venue: PerpsVenue = {
    api, accountOf: async () => 7n,
    market: async (id) => (id === MARKET ? { symbol: "SUI", clearingHouse: { objectId: MARKET, initialSharedVersion: "7" } } : null),
    orderDetails: async () => { asked.push("details"); return new Map([[waitingOrderId(MARKET, NUMBER), { account: 7n, left: 1n, reduceOnly: true, expiresAtMs: null, clientId: String(clientNumber("0f1c")) }]]); },
    limitOrderIds: async () => ["0f1c"], ...change,
  };
  const routes = createPerpsListRoutes({ kit, venue: () => change && venue, now: () => ms });
  const get = async (route: keyof PerpsListRoutes, path: string) => (await (routes[route] as unknown as (request: Request) => Promise<Response>)(new Request(BASE + path))).json();
  return { asked, get, later: (by: number) => { ms += by; } };
}

test("a waiting order knows the app's own order, and its fixed facts are read once", async () => {
  const { asked, get } = world();
  const first = await get("waiting", "/waiting-orders") as { orders: { order_id: string; direction: string }[]; held: { usd: string }[] };
  assert.deepEqual(first.orders.map(({ order_id, direction }) => [order_id, direction]), [["0f1c", "long"]]);
  assert.equal(first.held.length, 0);
  await get("waiting", "/waiting-orders");
  assert.deepEqual(asked.sort(), ["details", "markets", "markets", "prices"]);
});

test("one book for everyone who looks, and a new one after a second", async () => {
  const { asked, get, later } = world();
  const path = `/markets/aftermath%3A${MARKET}/book?levels=5`;
  await Promise.all([get("book", path), get("book", path)]);
  assert.deepEqual(asked, ["book"]);
  later(6_000);
  assert.equal((await get("book", path) as { at_ms: number }).at_ms, 1_798_415_072_160);
  assert.deepEqual(asked, ["book", "book"]);
});

test("a market that the app doesn't list, a wrong page and a switched off venue never reach Aftermath", async () => {
  const { asked, get } = world();
  await assert.rejects(get("book", `/markets/aftermath:0x${"bb".repeat(32)}/book`), { code: "not_found" });
  await assert.rejects(get("book", `/markets/aftermath:${MARKET}/book?levels=51`), { code: "invalid_parameter" });
  await assert.rejects(get("history", "/order-history?cursor=1"), { code: "invalid_parameter" });
  await assert.rejects(world(null).get("waiting", "/waiting-orders"), { code: "service_unavailable" });
  assert.deepEqual(asked, []);
});

test("a person without an account has empty lists", async () => {
  const { asked, get } = world({ accountOf: async () => null });
  assert.deepEqual((await get("waiting", "/waiting-orders") as { orders: unknown[] }).orders, []);
  assert.deepEqual((await get("history", "/order-history") as { events: unknown[] }).events, []);
  assert.deepEqual((await get("funding", "/funding") as { payments: unknown[] }).payments, []);
  assert.deepEqual(asked, []);
});
