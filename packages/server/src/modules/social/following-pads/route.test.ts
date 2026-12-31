import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { PAD_WALLETS_MAX, type PadAmong } from "@blast/core/modules/launchpad-contract/pads.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { hex } from "../../../../../core/test/kit.ts";
import type { SocialRequestContext, SocialRouteKit } from "../route-kit/route.ts";
import { createFollowingPadRoutes } from "./route.ts";

const LAUNCH = hex("1a");
const [FRIEND, OTHER, MINE] = [hex("f1"), hex("f2"), hex("f3")];

function world({ trading = true, follows = [FRIEND], owns = [FRIEND], visible = true, answer = () => Response.json({ wallets_checkpoint: 7, holders: [] }) }: Partial<{ trading: boolean; follows: string[]; owns: string[]; visible: boolean; answer: () => Response }> = {}) {
  const sent: { path: string; body: unknown }[] = [];
  const read: unknown[] = [];
  const kit = {
    route: (_spec: unknown, handler: (context: SocialRequestContext) => Promise<Response>) => (request: Request) =>
      handler({ request, trading, account: { account_id: "viewer" }, json: (body: unknown) => Response.json(body) } as unknown as SocialRequestContext),
  } as unknown as SocialRouteKit;
  const database = { read: async (sql: string, [, atMost]: readonly unknown[]) => {
    read.push(atMost);
    return { rows: (sql.includes("social_follows") ? follows : owns).slice(0, Number(atMost)).map((address) => ({ address, account_id: "friend", named_from_ms: "1000.5", shares: true })) };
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
  return { get, sent, read };
}

const failsWith = (code: string) => (error: unknown) => error instanceof SocialRouteError && error.code === code;

const page = (list: object) => () => Response.json({ wallets_checkpoint: 7, trades: [], holders: [], traders: [], wallet: null, ...list });

test("each list asks blast-infra for the followed wallets alone, with the public list's query", async () => {
  const { get, sent } = world({ answer: page({ total: 0 }) });
  await get("trades", "?side=buy&min_usd=100&from=5&to=9&label=whale&before=9-1-2&limit=200");
  await get("holders", "?sort=profit&trend=buying&limit=50&offset=100");
  await get("traders", `?period=7d&wallet=${FRIEND}`);
  await get("traders", `?wallet=${OTHER}`);
  await get("mine", "?side=sell");
  assert.deepEqual(sent, [
    // A trade from before its wallet was linked is left out there, so that no page and no cursor tells of it.
    { path: "/v1/pads/trades", body: { pad: "blast", wallets: [FRIEND], since: [1_001], launch_ids: [LAUNCH], side: "buy", min_usd: "100", from: 5, to: 9, label: "whale", before: "9-1-2", limit: 200 } },
    { path: `/v1/pads/coins/${LAUNCH}/holders`, body: { pad: "blast", wallets: [FRIEND], sort: "profit", trend: "buying", limit: 50, offset: 100 } },
    { path: `/v1/pads/coins/${LAUNCH}/traders`, body: { pad: "blast", wallets: [FRIEND], period: "7d", wallet: FRIEND } },
    // A stranger's own row is not asked for.
    { path: `/v1/pads/coins/${LAUNCH}/traders`, body: { pad: "blast", wallets: [FRIEND] } },
    { path: "/v1/pads/trades", body: { pad: "blast", wallets: [FRIEND], since: [0], launch_ids: [LAUNCH], side: "sell" } },
  ]);
});

test("someone who follows nobody gets an empty list without a ranking being made for it", async () => {
  const { get, sent } = world({ follows: [], owns: [MINE], answer: page({ total: 0, traders: [], wallet: null }) });
  assert.deepEqual(await (await get("holders")).json(), { wallets_checkpoint: null, total: 0, holders: [], next_offset: null });
  assert.deepEqual(await (await get("trades")).json(), { wallets_checkpoint: null, trades: [], next_before: null });
  await assert.rejects(get("trades", "?side=up"), failsWith("invalid_parameter"));
  assert.equal(sent.length, 0);
  // Only one's own rank is worth one.
  assert.deepEqual(await (await get("traders", `?wallet=${OTHER}`)).json(), { wallets_checkpoint: null, traders: [], total: 0, next_offset: null, wallet: null });
  assert.equal(sent.length, 0);
  await get("traders", `?wallet=${MINE}`);
  assert.deepEqual(sent[0]!.body, { pad: "blast", wallets: [], wallet: MINE });
});

test("more wallets than one read takes are refused, never listed in part", async () => {
  const wallets = (count: number) => Array.from({ length: count }, (_, n) => hex((n + 1).toString(16)));
  const most = world({ follows: wallets(PAD_WALLETS_MAX), answer: page({}) });
  await most.get("holders");
  assert.equal((most.sent[0]!.body as { wallets: string[] }).wallets.length, PAD_WALLETS_MAX);
  const over = world({ follows: wallets(6_000) });
  for (const list of ["trades", "holders", "traders"] as const) await assert.rejects(over.get(list), failsWith("following_too_many"));
  assert.deepEqual([over.sent.length, over.read], [0, [PAD_WALLETS_MAX + 1, PAD_WALLETS_MAX + 1, PAD_WALLETS_MAX + 1]], "and no more than that is read");
});

// Fails if "this coin isn't here" can pass for "there is no such list": the page hides the choice on the second.
test("a coin that isn't there and a list that isn't there are two answers", async () => {
  const from = (message: string, status = 404) => () => Response.json({ error: { code: "any", message } }, { status });
  await assert.rejects(world({ visible: false }).get("trades"), failsWith("coin_not_found"));
  await assert.rejects(world({ answer: from(`no pad launch ${LAUNCH}`) }).get("holders"), failsWith("coin_not_found"));
  await assert.rejects(world({ answer: () => new Response("gone", { status: 404 }) }).get("holders"), failsWith("coin_not_found"));
  await assert.rejects(world({ answer: from("no such route") }).get("holders"), failsWith("not_found"));
  // The reader of before takes `POST /v1/pads/trades`, without the fields that came later.
  await assert.rejects(world({ answer: from("invalid pad trades request", 400) }).get("trades"), failsWith("not_found"));
  await assert.rejects(world({ trading: false }).get("trades"), failsWith("not_found"));
});

test("a wrong query never reaches blast-infra, and each failure has its own answer", async () => {
  const { get, sent } = world();
  for (const query of ["?side=up", `?trader=${OTHER}`, "?limit=5&limit=6", "?wallets=1", "?since=1"]) await assert.rejects(get("trades", query), failsWith("invalid_parameter"));
  for (const query of ["?period=30d", "?offset=-1"]) await assert.rejects(get("traders", query), failsWith("invalid_parameter"));
  await assert.rejects(get("holders", "", "0x1"), failsWith("invalid_parameter"));
  assert.equal(sent.length, 0);
  for (const [status, code] of [[400, "invalid_parameter"], [401, "service_unavailable"], [503, "service_unavailable"]] as const) {
    await assert.rejects(world({ answer: () => Response.json({}, { status }) }).get("holders"), failsWith(code));
  }
});

test("a list that doesn't say how far it counts, or is unsure of a profit it tells, is not passed on", async () => {
  const row = { address: FRIEND, balance: "1", held_bps: null, history_known: true, realized_usd: "0", unrealized_usd: "0", profit_usd: "0", profit_bps: "0", rank: 1 };
  const unknown = { address: FRIEND, balance: "1", held_bps: null, history_known: false, realized_usd: null, unrealized_usd: null, profit_usd: null, profit_bps: null, rank: null };
  const body = async (list: object) => (await world({ answer: page(list) }).get("traders")).json();
  // Zero stays zero, and unknown stays unknown.
  assert.deepEqual((await body({ traders: [row, unknown] })).traders, [row, unknown]);
  assert.deepEqual(await (await world({ answer: () => Response.json({ wallets_checkpoint: 7, holders: null }) }).get("holders")).json(), { wallets_checkpoint: 7, holders: null });
  assert.deepEqual(await (await world({ answer: () => Response.json({ wallets_checkpoint: null, holders: null }) }).get("holders")).json(), { wallets_checkpoint: null, holders: null });
  await assert.rejects(world({ answer: () => Response.json({ wallets_checkpoint: null, holders: [] }) }).get("holders"), failsWith("service_unavailable"));
  for (const answer of [
    () => Response.json({ traders: [row] }),
    page({ traders: [{ ...unknown, profit_usd: "0" }] }),
    page({ traders: [{ ...unknown, rank: 3 }] }),
    page({ traders: [], wallet: { ...unknown, profit_usd: "12.5" } }),
    page({ traders: [{ address: FRIEND }] }),
  ]) await assert.rejects(world({ answer }).get("traders"), failsWith("service_unavailable"));
});

/** What blast-infra's reader answered in its own tests, every figure it can be unsure of among them (`pads.test.ts` in packages/core). */
const REAL = JSON.parse(readFileSync(new URL("../../../../../core/test/fixtures/modules/launchpad-contract/pad-answers-unknown.json", import.meta.url), "utf8")) as readonly { list: PadAmong | "wallet"; sort?: string; body: Record<string, unknown> }[];

test("blast-infra's real answers reach who asked unchanged, whatever they don't know", async () => {
  let passed = 0;
  for (const { list, sort, body } of REAL) {
    if (list === "wallet" || (body.wallets_checkpoint === null && body[list] !== null)) continue;
    const wallet = body.wallet as { address: string } | null | undefined;
    const rows = (body[list] as readonly { address?: string; trader?: string | null }[] | null)?.filter((row) => row.trader !== null) ?? null;
    const answer = { ...body, [list]: rows };
    const people = [...new Set([...(rows ?? []).map((row) => (row.trader ?? row.address)!), ...(wallet ? [wallet.address] : [])])];
    const query = new URLSearchParams({ ...(sort ? { sort } : {}), ...(wallet ? { wallet: wallet.address } : {}) });
    const { get } = world({ follows: people.length ? people : [FRIEND], owns: [], answer: () => Response.json(answer) });
    assert.deepEqual(await (await get(list, `?${query}`)).json(), answer);
    passed += 1;
  }
  assert.ok(passed > 20, `${passed} answers`);
});
