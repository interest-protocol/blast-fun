import assert from "node:assert/strict";
import test from "node:test";

import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { PAD_COIN_WALLETS_MAX } from "@blast/core/modules/launchpad-contract/pads.ts";
import { padTradesPageSchema } from "@blast/core/modules/launchpad-contract/pad-trades.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { hex } from "../../../../../core/test/kit.ts";
import type { SocialRequestContext, SocialRouteKit } from "../route-kit/route.ts";
import { createFollowingPadRoutes } from "./route.ts";

const LAUNCH = hex("1a");
const [FRIEND, OTHER] = [hex("f1"), hex("f2")];

function world({ trading = true, shares = true, follows = [FRIEND], visible = true, answer = () => Response.json({ holders: [] }) }: Partial<{ trading: boolean; shares: boolean; follows: string[]; visible: boolean; answer: () => Response }> = {}) {
  const asked: string[] = [];
  const sent: { path: string; body: unknown }[] = [];
  const kit = {
    route: (_spec: unknown, handler: (context: SocialRequestContext) => Promise<Response>) => (request: Request) =>
      handler({ request, trading, account: { account_id: "viewer" }, json: (body: unknown) => Response.json(body) } as unknown as SocialRequestContext),
  } as unknown as SocialRouteKit;
  const database = { read: async (sql: string) => {
    asked.push(sql);
    return { rows: follows.map((address) => ({ address, account_id: "friend", named_from_ms: "1000.5", shares })) };
  } } as unknown as ReadableDatabase;
  const routes = createFollowingPadRoutes({
    kit,
    primary: () => database,
    upstream: () => ({
      origin: "https://infra.test",
      visible: async () => visible,
      fetch: async (input, init) => {
        assert.equal(init?.method, "POST");
        sent.push({ path: new URL(String(input)).pathname, body: JSON.parse(String(init?.body)) });
        return answer();
      },
    }),
  });
  const get = (list: keyof typeof routes, query = "", launch = LAUNCH) =>
    (routes[list] as unknown as (request: Request) => Promise<Response>)(new Request(`https://blast.fun/api/social/me/${list === "mine" ? `pads/coins/${launch}/trades` : `following/pads/coins/${launch}/${list}`}${query}`));
  return { get, sent, asked };
}

const failsWith = (code: string) => (error: unknown) => error instanceof SocialRouteError && error.code === code;

test("each list asks blast-infra for the followed wallets alone, with the public list's query", async () => {
  const { get, sent } = world({ answer: () => Response.json({ trades: [], holders: [], total: 0 }) });
  await get("trades", "?side=buy&min_usd=100&from=5&to=9&label=whale&before=9-1-2&limit=200");
  await get("holders", "?sort=profit&trend=buying&limit=50&offset=100");
  await get("traders", `?period=7d&wallet=${OTHER}`);
  assert.deepEqual(sent, [
    { path: "/v1/pads/trades", body: { wallets: [FRIEND], launch_ids: [LAUNCH], side: "buy", min_usd: "100", from: 5, to: 9, label: "whale", before: "9-1-2", limit: 200 } },
    { path: `/v1/pads/coins/${LAUNCH}/holders`, body: { wallets: [FRIEND], sort: "profit", trend: "buying", limit: 50, offset: 100 } },
    { path: `/v1/pads/coins/${LAUNCH}/traders`, body: { wallets: [FRIEND], period: "7d", wallet: OTHER } },
  ]);
});

test("a trade from before its wallet was linked is left out, and the page keeps its shape", async () => {
  const trade = (trader: string | null, at: number) => ({ trader, timestamp_ms: at, action: "buy" });
  const { get } = world({ answer: () => Response.json({ pads_checkpoint: 7, next_before: "9-1-2", trades: [trade(FRIEND, 1_001), trade(FRIEND, 1_000), trade(OTHER, 2_000), trade(null, 2_000)] }) });
  assert.deepEqual(await (await get("trades")).json(), { pads_checkpoint: 7, next_before: "9-1-2", trades: [trade(FRIEND, 1_001)] });
});

// Fails if Following says of somebody with a private portfolio what they hold or made.
test("whoever keeps their portfolio to themselves is in Following's trades with the plain trade alone", async () => {
  const plain = { cursor: "9-1-2", launch_id: LAUNCH, timestamp_ms: 1_001, digest: "d", venue: "curve", trader: FRIEND, side: "sell", quote_amount: "5", coin_amount: "7", amount_usd: "3", market_cap_usd: "9" };
  const told = { ...plain, labels: ["whale"], action: "sell_part", sold_bps: "5000", held: "7", gain_usd: "12", realized_usd: "12", history_known: true, later_field: "1" };
  const page = (shares: boolean) => world({ shares, answer: () => Response.json({ next_before: null, trades: [told] }) });
  assert.deepEqual(await (await page(true).get("trades")).json(), { next_before: null, trades: [told] });
  const kept = await (await page(false).get("trades")).json();
  assert.deepEqual(kept, { next_before: null, trades: [{ ...plain, labels: [], action: null, sold_bps: null, held: null, gain_usd: null, realized_usd: null, history_known: null, later_field: null, withheld: true }] });
  assert.equal(padTradesPageSchema.safeParse(kept).success, true, "the page still reads it");
  assert.deepEqual(await (await page(false).get("mine")).json(), { next_before: null, trades: [told] }, "the viewer's own say everything");
  // A label says what they hold as well: who is asked for by one is only whoever shares that.
  for (const [query, sharing] of [["", false], ["?label=whale", true]] as const) {
    const { get, asked } = page(true);
    await get("trades", query);
    assert.equal(/AND s\.portfolio_public/.test(asked[0]!), sharing, query);
  }
});

test("the viewer's own list is every trade of their linked wallets, also from before they linked them", async () => {
  const trade = { trader: FRIEND, timestamp_ms: 1, action: "buy" };
  const { get, sent } = world({ answer: () => Response.json({ next_before: null, trades: [trade] }) });
  assert.deepEqual(await (await get("mine", "?side=sell")).json(), { next_before: null, trades: [trade] });
  assert.deepEqual(sent, [{ path: "/v1/pads/trades", body: { wallets: [FRIEND], launch_ids: [LAUNCH], side: "sell" } }]);
  await assert.rejects(get("mine", `?trader=${OTHER}`), failsWith("invalid_parameter"));
});

test("someone who follows nobody gets the empty list blast-infra answers", async () => {
  const { get, sent } = world({ follows: [], answer: () => Response.json({ total: 0, holders: [] }) });
  assert.deepEqual(await (await get("holders")).json(), { total: 0, holders: [] });
  assert.deepEqual(sent[0]!.body, { wallets: [] });
});

// Fails if the list is quietly cut to the wallets one read takes.
test("someone who follows more wallets than one read takes is told, and nothing is read", async () => {
  const follows = Array.from({ length: PAD_COIN_WALLETS_MAX + 1 }, (_, i) => "0x" + i.toString(16).padStart(64, "0"));
  const { get, sent } = world({ follows });
  for (const list of ["trades", "holders", "traders"] as const) await assert.rejects(get(list), failsWith("following_too_many"));
  assert.equal(sent.length, 0);
  await world({ follows: follows.slice(1) }).get("holders");
});

// Fails if "this coin isn't here" can pass for "there is no such list": the page hides the choice on the second.
test("a coin that isn't there and a list that isn't there are two answers", async () => {
  const from = (message: string) => () => Response.json({ error: { code: "not_found", message } }, { status: 404 });
  await assert.rejects(world({ visible: false }).get("trades"), failsWith("coin_not_found"));
  await assert.rejects(world({ answer: from(`no pad launch ${LAUNCH}`) }).get("holders"), failsWith("coin_not_found"));
  await assert.rejects(world({ answer: () => new Response("gone", { status: 404 }) }).get("holders"), failsWith("coin_not_found"));
  await assert.rejects(world({ answer: from("no such route") }).get("holders"), failsWith("not_found"));
  await assert.rejects(world({ trading: false }).get("trades"), failsWith("not_found"));
});

test("a wrong query never reaches blast-infra, and each failure has its own answer", async () => {
  const { get, sent } = world();
  for (const query of ["?side=up", `?trader=${OTHER}`, "?limit=5&limit=6", "?wallets=1"]) await assert.rejects(get("trades", query), failsWith("invalid_parameter"));
  await assert.rejects(get("holders", "", "0x1"), failsWith("invalid_parameter"));
  assert.equal(sent.length, 0);
  for (const [status, code] of [[400, "invalid_parameter"], [401, "service_unavailable"], [503, "service_unavailable"]] as const) {
    await assert.rejects(world({ answer: () => Response.json({}, { status }) }).get("holders"), failsWith(code));
  }
});

// Fails if a data service from before one of the filters breaks the list: the page asks wallet by wallet on `not_found`.
test("a data service that doesn't know the request says there is no such list", async () => {
  const refuses = (message: string) => () => Response.json({ error: { code: "invalid_parameter", message } }, { status: 400 });
  await assert.rejects(world({ answer: refuses("invalid pad trades request") }).get("trades"), failsWith("not_found"));
  await assert.rejects(world({ answer: refuses("before is not a cursor") }).get("trades"), failsWith("invalid_parameter"));
});
