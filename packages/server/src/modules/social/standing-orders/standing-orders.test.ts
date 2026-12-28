import assert from "node:assert/strict";
import test from "node:test";

import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { STANDING_ORDER_FILLS, standingOrdersSchema } from "@blast/core/modules/social/contracts/standing-orders.ts";

import type { SocialAccountWalletLister } from "../accounts/me-route.ts";
import type { SocialRequestContext, SocialRouteKit } from "../route-kit/route.ts";
import { createOrderLists } from "./aftermath.ts";
import { createOrderCoins, type OrderCoins } from "./coins.ts";
import { createStandingOrdersRoute } from "./route.ts";
import type { CoinNames } from "./view.ts";

const NOW = 1_798_488_000_000;
const HOUR = 3_600_000;
const id = (place: number) => `0x${place.toString(16).padStart(64, "0")}`;
const [MINE, OTHER] = [id(0xa1), id(0xa2)];
const COIN = `${id(0xc0)}::dog::DOG`;
const names: CoinNames = new Map([[SUI_COIN_TYPE, { symbol: "SUI", decimals: 9 }], [COIN, { symbol: "DOG", decimals: 6 }]]);

const fill = (place: number, atMs: number, change = {}) => ({ allocatedCoin: { coin: "0x2::sui::SUI", amount: "100" }, buyCoin: { coin: COIN, amount: String(place) }, txnDigest: `digest${place}`, txnTimestamp: atMs, ...change });
const dca = (place: number, { trades = [fill(1, NOW - HOUR)], left = 3, ...change }: Readonly<{ trades?: readonly unknown[]; left?: number } & Record<string, unknown>> = {}) => ({
  objectId: id(place), trades, failed: [{ timestamp: NOW - HOUR, reason: "INTERNAL" }],
  overview: {
    allocatedCoin: { coin: "0x2::sui::SUI", amount: "400n" }, buyCoin: { coin: COIN, amount: "1n" }, totalSpent: "100n", intervalMs: HOUR, totalTrades: 4, tradesRemaining: left,
    created: { timestamp: NOW - 2 * HOUR, txnDigest: "c" }, nextTrade: { timestamp: NOW - HOUR }, recipient: MINE, progress: 0.25, ...change,
  },
});
const limit = (place: number, change: Record<string, unknown> = {}) => ({
  objectId: id(place), recipient: MINE, allocatedCoin: { coin: COIN, amount: "1000n" }, buyCoin: { coin: "0x2::sui::SUI", amount: "50n" }, currentAmountSold: "1000n", currentAmountBought: "55n",
  created: { timestamp: NOW - 3 * HOUR }, finished: { timestamp: NOW - place * 1_000 }, expiryTimestamp: NOW + HOUR, status: "Filled", outputToInputStopLossExchangeRate: 0.1, ...change,
});

type Lists = Partial<Record<"dca/active" | "dca/past" | "limit-orders/past", unknown>>;
function world(lists: Lists, { wallets = [MINE], coins = { known: () => names, find: async () => undefined } }: Readonly<{ wallets?: readonly string[]; coins?: OrderCoins }> = {}) {
  let ms = NOW;
  const asked: string[] = [];
  const transport = (async (url: string, init: RequestInit) => {
    const path = url.slice("https://aftermath.finance/api/".length) as keyof Lists;
    const { walletAddress } = JSON.parse(String(init.body)) as { walletAddress: string };
    asked.push(`${path} ${walletAddress}`);
    const answer = lists[path] ?? [];
    const body = typeof answer === "function" ? await answer(walletAddress) : answer;
    return body instanceof Response ? body : Response.json(body);
  }) as unknown as typeof fetch;
  const kit = { route: (_spec: unknown, handler: (context: SocialRequestContext) => Promise<Response>) => (request: Request) => handler({ request, account: { account_id: "me" }, consumeAccount: async () => undefined, json: (body: unknown) => Response.json(body) } as unknown as SocialRequestContext) } as unknown as SocialRouteKit;
  const lister: SocialAccountWalletLister = { wallets: async () => wallets.map((address) => ({ address, kind: "external" as const, linked_at_ms: 1, app: "Slush" })) as never };
  const route = createStandingOrdersRoute({ kit, wallets: lister, lists: createOrderLists(transport), coins, now: () => ms }) as unknown as (request: Request) => Promise<Response>;
  const get = async (query = "") => standingOrdersSchema.parse(await (await route(new Request(`https://blast.fun/api/social/me/standing-orders${query}`))).json());
  return { get, asked, later: (by: number) => { ms += by; } };
}

test("open DCAs show what they paid, got and do next, and open limit orders are named as unread", async () => {
  const trades = Array.from({ length: 25 }, (_, place) => fill(place, NOW - HOUR + place));
  const { get } = world({ "dca/active": [dca(1, { trades: [...trades, fill(99, NOW, { buyCoin: { coin: USDC_COIN_TYPE, amount: "7" } })] })] });
  const { orders: [order], unread, next_cursor: next, as_of_ms: at } = await get();
  assert.deepEqual([order!.id, order!.kind, order!.state, order!.side, order!.wallet, order!.recipient], [id(1), "dca", "open", "buy", { address: MINE, kind: "external", app: "Slush" }, null]);
  assert.deepEqual(order!.pay, { coin_type: SUI_COIN_TYPE, symbol: "SUI", decimals: 9, atoms: "400", done_atoms: "100" });
  assert.deepEqual(order!.receive, { coin_type: COIN, symbol: "DOG", decimals: 6, done_atoms: "1" });
  assert.deepEqual([order!.dca!.trades, order!.dca!.trades_left, order!.dca!.next_at_ms, order!.dca!.failed, order!.dca!.fills.length], [4, 3, NOW + 24, 1, STANDING_ORDER_FILLS]);
  assert.equal(order!.dca!.fills[0]!.digest, "digest24", "the newest first, and no trade of other coins");
  assert.deepEqual([unread, next, at], [[{ wallet: MINE, kind: "limit", reason: "signature_needed" }], null, NOW]);
});

test("past orders of both kinds come newest first, page by page, each once", async () => {
  const states = ["Filled", "Canceled", "Failed", "Expired", "StopLossTriggered"];
  const { get } = world({ "limit-orders/past": states.map((status, place) => limit(place + 1, { status })), "dca/past": [dca(20, { left: 0 }), dca(21, { trades: [] })] });
  const seen: (readonly [string, string])[] = [];
  let query = "?state=past&limit=3";
  for (let page = 0; page < 4; page += 1) {
    const { orders, next_cursor: next, unread } = await get(query);
    seen.push(...orders.map(({ id: order, state }) => [order, state] as const));
    assert.deepEqual(unread, []);
    if (!next) break;
    query = `?state=past&limit=3&cursor=${next}`;
  }
  assert.deepEqual(seen, [[id(1), "completed"], [id(2), "cancelled"], [id(3), "failed"], [id(4), "expired"], [id(5), "stopped"], [id(20), "completed"], [id(21), "ended"]]);
  const [first] = (await get("?state=past")).orders;
  assert.deepEqual([first!.side, first!.limit, first!.ended_at_ms], ["sell", { least_atoms: "50", expires_at_ms: NOW + HOUR, has_stop_loss: true }, NOW - 1_000]);
});

test("coins that go to another wallet name it, and dollars are what SUI is bought with", async () => {
  const { get } = world({ "limit-orders/past": [limit(1, { recipient: "0xa2", allocatedCoin: { coin: USDC_COIN_TYPE, amount: "5n" } })] });
  const [order] = (await get("?state=past")).orders;
  assert.deepEqual([order!.recipient, order!.side, order!.receive.coin_type], [OTHER, "buy", SUI_COIN_TYPE]);
});

test("what can't be read is named, and the rest is there", async () => {
  const { get } = world({ "dca/past": (wallet: string) => (wallet === OTHER ? new Response("no", { status: 500 }) : [dca(1), { objectId: "odd" }]) }, { wallets: [MINE, OTHER] });
  const { orders, unread } = await get("?state=past");
  assert.deepEqual([orders.map((order) => order.id), unread], [[id(1)], [{ wallet: MINE, kind: "dca", reason: "unavailable" }, { wallet: OTHER, kind: "dca", reason: "unavailable" }]]);
  await assert.rejects(world({ "dca/active": [{ objectId: "odd" }] }).get(), { code: "orders_unavailable" });
  const away = world({ "dca/active": () => new Response("no", { status: 429 }) });
  await assert.rejects(away.get(), { code: "orders_unavailable" });
  assert.deepEqual((await world({}, { wallets: [] }).get()).orders, []);
});

test("without a coin's decimals none are guessed", async () => {
  const { get } = world({ "dca/active": [dca(1)] }, { coins: { known: () => new Map(), find: () => Promise.reject(new Error("away")) } });
  const [order] = (await get()).orders;
  assert.deepEqual([order!.pay.decimals, order!.receive.symbol, order!.pay.atoms], [null, null, "400"]);
});

test("a wrong question asks nobody", async () => {
  const { get, asked } = world({});
  for (const query of ["?state=all", "?limit=0", "?limit=101", "?cursor=1", "?state=open&state=past"]) await assert.rejects(get(query), { code: "invalid_parameter" }, query);
  assert.deepEqual(asked, []);
});

test("the next trade is an interval after the last one, and an order without an end or a stop loss says so", async () => {
  const waiting = dca(1, { trades: [], nextTrade: { timestamp: NOW + 5_000 } });
  const late = dca(2, { trades: [fill(1, NOW - 2 * HOUR)] });
  const { get } = world({ "dca/active": [waiting, late], "limit-orders/past": [limit(3, { expiryTimestamp: Number.MAX_SAFE_INTEGER, outputToInputStopLossExchangeRate: 0 })] });
  const next = new Map((await get()).orders.map((order) => [order.id, order.dca!.next_at_ms]));
  assert.deepEqual([next.get(id(1)), next.get(id(2))], [NOW + 5_000, null]);
  assert.deepEqual((await get("?state=past")).orders[0]!.limit, { least_atoms: "50", expires_at_ms: null, has_stop_loss: false });
});

test("the next page never comes from an older read than the page before it", async () => {
  const lists: Record<string, unknown[]> = { "limit-orders/past": [limit(30)] };
  const [first, second] = [world(lists as Lists), world(lists as Lists)];
  await second.get("?state=past");
  lists["limit-orders/past"] = [limit(10), limit(20), limit(30)];
  for (const each of [first, second]) each.later(3_000);
  const page = await first.get("?state=past&limit=1");
  const rest = await second.get(`?state=past&cursor=${page.next_cursor}`);
  assert.deepEqual([page.orders, rest.orders].map((orders) => orders.map((order) => order.id)), [[id(10)], [id(20), id(30)]]);
});

test("a DCA that failed after its last trade is as new as that", async () => {
  const failed = { ...dca(1, { trades: [fill(1, NOW - 9 * HOUR)] }), failed: [{ timestamp: NOW - 1_000 }] };
  const { get } = world({ "dca/past": [failed], "limit-orders/past": [limit(5)] });
  assert.deepEqual((await get("?state=past")).orders.map((order) => order.id), [id(1), id(5)]);
});

test("somebody with many slow wallets sees all of them within the time", async () => {
  const slow = async () => { await new Promise((resolve) => setTimeout(resolve, 300)); return [dca(1)]; };
  const wallets = Array.from({ length: 10 }, (_, place) => id(0xb0 + place));
  assert.equal((await world({ "dca/active": slow }, { wallets }).get()).orders.length, 10);
});

test("names come from our list, then the index, then the chain, and are kept", async () => {
  const asked: string[] = [];
  const [indexed, chain, nowhere] = ["indexed", "chain", "nowhere"].map((name, place) => `${id(place + 1)}::${name}::X`) as [string, string, string];
  const coins = createOrderCoins({
    database: () => ({ read: async (_sql: string, [types]: [readonly string[]]) => { asked.push(`index ${types.length}`); return { rows: types.includes(indexed) ? [{ coin_type: indexed, symbol: "IN", decimals: 5 }] : [] }; } }) as never,
    onChain: async (type) => { asked.push(type); if (type === nowhere) throw new Error("away"); return { symbol: "CH", decimals: 7 }; },
  });
  const types = [SUI_COIN_TYPE, indexed, chain, nowhere];
  assert.deepEqual([...coins.known(types).keys()], [SUI_COIN_TYPE]);
  await coins.find(types);
  assert.deepEqual([...coins.known(types)].map(([, coin]) => coin), [{ symbol: "SUI", decimals: 9 }, { symbol: "IN", decimals: 5 }, { symbol: "CH", decimals: 7 }]);
  await coins.find(types);
  assert.deepEqual(asked, ["index 3", chain, nowhere, "index 1", nowhere]);
});

test("when many wait for Aftermath, a list that is here is still answered", async () => {
  let slow = false;
  const answer = Promise.withResolvers<unknown[]>();
  const wallets = [MINE];
  const { get } = world({ "dca/active": (wallet: string) => (slow && wallet !== MINE ? answer.promise : [dca(1)]) }, { wallets });
  await get();
  slow = true;
  const waits = Array.from({ length: 20 }, (_, place) => { wallets[0] = id(0xd0 + place); return get().then(() => "read", (error: { code?: string }) => error.code); });
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
  wallets[0] = MINE;
  assert.equal((await get()).orders.length, 1);
  answer.resolve([]);
  assert.equal((await Promise.all(waits)).filter((end) => end === "service_unavailable").length, 4);
});

test("many who need the same unknown coin cause one look, and a slow index holds two reads at most", async () => {
  let [index, chain] = [0, 0];
  const coins = createOrderCoins({
    database: () => ({ read: () => { index += 1; return new Promise(() => undefined); } }) as never,
    onChain: async () => { chain += 1; return { symbol: "CH", decimals: 7 }; },
  });
  const type = (place: number) => `${id(place)}::coin::X`;
  for (let person = 0; person < 10; person += 1) void coins.find([type(1)]);
  void coins.find([type(2)]);
  await coins.find([type(3)]);
  assert.deepEqual([index, chain, coins.known([type(3)]).size], [2, 1, 1]);
});

test("a wallet's list is read once for ten seconds, and says when", async () => {
  const { get, asked, later } = world({ "dca/active": [dca(1)] });
  await Promise.all([get(), get()]);
  later(9_000);
  assert.deepEqual([(await get()).as_of_ms, (await get(`?after=${NOW}`)).as_of_ms, asked.length], [NOW, NOW, 1]);
});

test("who opens the page gets the last list at once, and then waits for the new one", async () => {
  const lists: Record<string, unknown[]> = { "dca/active": [dca(1)] };
  const { get, later, asked } = world(lists as Lists);
  assert.equal((await get()).next_read_ms, 60_000);
  lists["dca/active"] = [];
  later(60_000);
  const last = await get();
  assert.deepEqual([last.orders.length, last.as_of_ms, last.next_read_ms], [1, NOW, 1_000]);
  later(1_000);
  const next = await get(`?after=${last.read_at_ms}`);
  assert.deepEqual([next.orders.length, next.next_read_ms, asked.length], [0, 60_000, 2]);
  later(60_000);
  assert.deepEqual([(await get(`?after=${next.read_at_ms}`)).as_of_ms, asked.length], [NOW + 121_000, 3], "one read for each look");
});

test("a later page doesn't take a read that began before the first page", async () => {
  const lists: Record<string, unknown> = { "limit-orders/past": [limit(10), limit(20)] };
  const slow = Promise.withResolvers<unknown[]>();
  let first = true;
  const late = world({ ...lists, "limit-orders/past": () => { if (!first) return lists["limit-orders/past"]; first = false; return slow.promise; } } as Lists);
  const early = late.get("?state=past");
  await new Promise((resolve) => setImmediate(resolve));
  const other = world(lists as Lists);
  for (const each of [late, other]) each.later(1_000);
  const page = await other.get("?state=past&limit=1");
  const rest = await late.get(`?state=past&cursor=${page.next_cursor}`);
  assert.deepEqual(rest.orders.map((order) => order.id), [id(20)]);
  slow.resolve([limit(10)]);
  assert.equal((await early).orders.length, 1);
  assert.equal((await late.get("?state=past")).orders.length, 2, "the older read doesn't replace the newer one");
});

test("pages that come from two servers in turn read the lists once each", async () => {
  const orders = Array.from({ length: 40 }, (_, place) => limit(place + 1));
  const servers = [world({ "limit-orders/past": orders }), world({ "limit-orders/past": orders })];
  const seen: string[] = [];
  let query = "?state=past&limit=5";
  for (let page = 0; page < 8; page += 1) {
    const { orders: found, next_cursor: next } = await servers[page % 2]!.get(query);
    seen.push(...found.map((order) => order.id));
    for (const each of servers) each.later(500);
    query = `?state=past&limit=5&cursor=${next}`;
  }
  assert.deepEqual([seen, servers.map(({ asked }) => asked.length)], [orders.map(({ objectId }) => objectId), [2, 2]]);
});

test("an order that ended never comes back from a server whose list is a little older", async () => {
  const lists: Record<string, unknown[]> = { "dca/active": [dca(1)] };
  const [first, second] = [world(lists as Lists), world(lists as Lists)];
  await second.get();
  for (const each of [first, second]) each.later(3_000);
  lists["dca/active"] = [];
  const shown = await first.get();
  assert.equal(shown.orders.length, 0);
  second.later(1_000);
  assert.deepEqual([(await second.get(`?after=${shown.read_at_ms}`)).orders.length, second.asked.length], [0, 2]);
  await second.get("?after=999999999999999");
  assert.equal(second.asked.length, 2, "a time that is still to come is now");
});

test("a wallet that takes longer than people first wait is there in the next answer, whichever server gives it", async () => {
  const lists = { "dca/active": async (wallet: string) => {
    if (wallet === OTHER) await new Promise((resolve) => { setTimeout(resolve, 2_700); });
    return [dca(wallet === OTHER ? 2 : 1)];
  } };
  const servers = [world(lists, { wallets: [MINE, OTHER] }), world(lists, { wallets: [MINE, OTHER] })];
  const first = await servers[0]!.get();
  assert.deepEqual([first.orders.length, first.unread.some(({ wallet, kind }) => wallet === OTHER && kind === "dca"), first.next_read_ms], [1, true, 1_000]);
  for (const each of servers) each.later(3_500);
  const next = await servers[1]!.get(`?after=${first.read_at_ms}`);
  assert.deepEqual([next.orders.length, next.next_read_ms], [2, 60_000]);
  const one = world(lists, { wallets: [OTHER] });
  const alone = await one.get();
  assert.deepEqual([alone.orders.length, alone.unread.length, alone.next_read_ms], [0, 2, 1_000], "not known yet, and no failure");
  one.later(3_500);
  assert.deepEqual([(await one.get(`?after=${alone.read_at_ms}`)).orders.length, one.asked.length], [1, 1], "the read that ran already is enough");
});

test("a cursor has its own time, so an after beside it reads nothing again", async () => {
  const { get, later, asked } = world({ "limit-orders/past": [limit(1), limit(2)] });
  const page = await get("?state=past&limit=1");
  later(1_000);
  await get(`?state=past&limit=1&cursor=${page.next_cursor}&after=${NOW + 1_000}`);
  assert.equal(asked.length, 2);
});
