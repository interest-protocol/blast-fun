import { readOnReturn } from "#web/lib/query/polling.ts";
import { trackedPoolCoins } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { focusManager, QueryClient, QueryObserver } from "@tanstack/react-query";
import { invalidateAfter } from "#web/lib/query/invalidate.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { marketClock, marketPoll } from "./market-batch.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { HOME_DEFAULT_QUERY } from "@blast/core/modules/social/contracts/home.ts";
import {
  coinPageAnswer,
  coinPageQuery,
  coinsByIdsQuery,
  recentCoinsQuery,
  followedFiguresQuery,
  fetchHomePage,
  fetchHomeCoins,
  fetchHomeThread,
  fetchHomeTraders,
  fetchHomeDiscussion,
  fetchHomeFollowing,
} from "./home-client.ts";

const as_of = { checkpoint: 1, timestamp_ms: 1, lag_ms: 0 };
const totals = {
  scope: "pool",
  window: "24h",
  from_ms: -86_399_999,
  to_ms: 1,
  participants: 0,
  events: 0,
  buyers: 0,
  sellers: 0,
  backers: 0,
  claimers: 0,
  bought: [],
  sold: [],
  committed: [],
  latest_ms: null,
};
const coin = {
  presale_id: null,
  coin_type: "0x1::coin::COIN",
  symbol: "COIN",
  name: "Coin",
  icon_url: null,
  decimals: 24,
  lifecycle: "migrated",
  venue: "cetus",
  tradable: true,
  opened_ms: null,
  launched_ms: null,
  launch_id: null,
  quote: { type: "quote", symbol: "Q", decimals: 24 },
  sale: null,
  price_usd: null,
  price_as_of_ms: null,
  change_24h_bps: null,
  holders: null,
  holders_as_of_ms: null,
  fdv_usd: null,
  spark: [],
  activity: { ...totals, preview: [] },
  discussion: { posts: 0 },
  rank: { score: 0, why: "No activity" },
  top_holders: { holders: [], share_bps: null },
};
const page = {
  coins: [coin],
  page: 1,
  pages: 1,
  total: 1,
  next_cursor: null,
  window: "24h",
  clock_ms: 1,
  as_of,
};
const presale = `0x${"a".repeat(64)}`;

test("Home reads validate complete nested payloads and retain signed windows and indexed decimals", async (t) => {
  const original = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = original;
  });
  let body: unknown = page;
  globalThis.fetch = async () => Response.json(body);
  assert.deepEqual(await fetchHomePage(HOME_DEFAULT_QUERY, null), page);
  body = {
    ...page,
    coins: [
      {
        ...coin,
        activity: {
          ...coin.activity,
          bought: [
            {
              quote_type: "Q",
              quote_symbol: "Q",
              quote_decimals: 24,
              atoms: 1,
              usd: null,
              usd_complete: false,
            },
          ],
        },
      },
    ],
  };
  await assert.rejects(
    fetchHomePage(HOME_DEFAULT_QUERY, null),
    /Something went wrong on our side/,
  );
  body = { coins: [coin], missing: [], window: "24h", clock_ms: 1, as_of };
  assert.deepEqual(await fetchHomeCoins([presale], "24h"), body);
  body = {
    presale_id: presale,
    coin_type: null,
    participants: [],
    totals,
    next_cursor: null,
    window: "24h",
    clock_ms: 1,
    as_of,
  };
  assert.deepEqual(await fetchHomeThread(presale, "24h", null), body);
  body = { ...(body as object), participants: [{}] };
  await assert.rejects(
    fetchHomeThread(presale, "24h", null),
    /Something went wrong on our side/,
  );
  body = {
    search: "",
    page: 1,
    limit: 5,
    total: 0,
    global_total: 0,
    window: "24h",
    clock_ms: 1,
    traders: [],
    as_of,
  };
  assert.deepEqual(await fetchHomeTraders("24h"), body);
  body = { ...(body as object), traders: [{}] };
  await assert.rejects(fetchHomeTraders("24h"), /Something went wrong on our side/);
  body = { presale_id: presale, items: [], total: 0, next_cursor: null, as_of };
  assert.deepEqual(await fetchHomeDiscussion(presale, null), body);
  body = { ...(body as object), items: [{}] };
  await assert.rejects(
    fetchHomeDiscussion(presale, null),
    /Something went wrong on our side/,
  );
});

test("Following rejects incomplete successful modes without changing authentication or refusals", async () => {
  let body: unknown = { ...page, mode: "coins", following: 0 };
  let status = 200;
  const requests: RequestInit[] = [];
  const options = {
    getAccessToken: async () => "test-token",
    fetch: (async (_input, init) => {
      requests.push(init!);
      return Response.json(body, { status });
    }) as typeof fetch,
  };
  const request = { mode: "coins", window: "24h" } as const;
  assert.equal((await fetchHomeFollowing(options, request)).status, "ok");
  assert.equal(requests[0]?.cache, "no-store");
  assert.equal(
    (requests[0]?.headers as Record<string, string>).authorization,
    "Bearer test-token",
  );
  body = { mode: "coins", window: "24h", clock_ms: 1, as_of };
  assert.equal((await fetchHomeFollowing(options, request)).status, "error");
  status = 401;
  body = { error: { code: "unauthorized" } };
  assert.equal((await fetchHomeFollowing(options, request)).status, "refused");
});

function marketClient(t: import("node:test").TestContext) {
  const client = new QueryClient();
  const requests: URLSearchParams[] = [];
  const original = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = original;
    client.clear();
  });
  const now = Date.now();
  function answer(ids: string[], age = 0, checkpoint = 5) {
    return {
      coins: ids.map(coin_type => ({ ...coin, coin_type, change_24h_bps: 250 })),
      as_of: { ...as_of, timestamp_ms: now - age, checkpoint },
      clock_ms: now - age, window: "24h", missing: [] as string[],
    };
  }
  globalThis.fetch = async input => {
    const params = new URL(String(input), "https://blast.fun").searchParams;
    requests.push(params);
    return Response.json(answer(params.getAll("presale")));
  };
  return { client, requests, answer, now };
}

const [a, b, c, d] = ["0x1::a::A", "0x2::b::B", "0x3::c::C", "0x4::d::D"] as const;
const quotes = (...ids: string[]) => coinsByIdsQuery(ids, "24h", 1, "market");

test("a fresh launch and terminal reuse their actual clocks, only stale and unseen quotes travel together", async t => {
  const { client, requests, answer, now } = marketClient(t);
  const home = answer([a], 20_000, 2);
  client.setQueryData<unknown>(queryKeys.appHome("1h"), { ...home, window: "1h", columns: { new: home.coins } });
  client.setQueryData<unknown>(coinsByIdsQuery([b], "24h", undefined, "row").queryKey, answer([b], 5_000, 4));
  client.setQueryData<unknown>(quotes(c).queryKey, answer([c], 61_000, 1));
  const result = await client.fetchQuery(quotes(b, c, a, d));
  assert.deepEqual(requests.map(q => q.getAll("presale")), [[c, d]]);
  assert.equal(requests[0]?.get("by_coin"), "1");
  assert.deepEqual(result.coins.map(row => row.coin_type), [b, c, a, d]);
  assert.equal(result.clock_ms, now - 20_000);
  assert.equal(marketClock(result, b).as_of.checkpoint, 4);
  assert.equal(marketClock(result, c).as_of.checkpoint, 5);
  await client.fetchQuery(quotes(d, a, c));
  assert.equal(requests.length, 1);
});

test("saved rows share Trending and terminal data, never a thinner quote or a different window", async t => {
  const { client, requests, answer } = marketClient(t);
  client.setQueryData<unknown>(queryKeys.home.discover("?rolling_change=1&trader_stats=1"), answer([a]));
  client.setQueryData<unknown>(coinsByIdsQuery([b], "24h", undefined, "row").queryKey, answer([b]));
  client.setQueryData<unknown>(quotes(c).queryKey, answer([c]));
  client.setQueryData<unknown>(followedFiguresQuery([d], "1h").queryKey, { ...answer([d]), window: "1h" });
  await client.fetchQuery(followedFiguresQuery([a, b, c, d], "24h"));
  assert.deepEqual(requests.map(q => q.getAll("presale")), [[c, d]]);
  assert.equal(requests[0]?.get("trader_stats"), "1");
  await client.fetchQuery(followedFiguresQuery([c], "24h"));
  assert.equal(requests.length, 1);
  await client.fetchQuery(coinsByIdsQuery([c], "24h", undefined, "row"));
  assert.equal(requests[1]?.get("recorded_high"), "1");
  assert.equal(requests[1]?.has("by_coin"), false);
});

test("invalidated, retained and expired opens refresh while a recent confirmed miss waits", async t => {
  const { client, requests, answer, now } = marketClient(t);
  client.setQueryData<unknown>(quotes(a).queryKey, answer([a]));
  await client.invalidateQueries({ queryKey: quotes(a).queryKey });
  const held = answer([b]);
  client.setQueryData<unknown>(quotes(b).queryKey, { ...held, coins: [{ ...held.coins[0], retainedMarketAsOf: now }] });
  const expired = answer([c]);
  client.setQueryData<unknown>(quotes(c).queryKey, { ...expired, coins: [{ ...expired.coins[0], live_inputs: { open_24h_until_ms: now } }] });
  client.setQueryData<unknown>(quotes(d).queryKey, { ...answer([]), missing: [d], excluded: [] });
  const reply = await client.fetchQuery(quotes(a, b, c, d));
  assert.deepEqual(reply.missing, [d]);
  assert.deepEqual(requests.map(q => q.getAll("presale")), [[a, b, c]]);
});

test("overlapping API answers cannot renew an old row through a new list", async t => {
  const { client, requests, answer, now } = marketClient(t);
  globalThis.fetch = async input => {
    const ids = new URL(String(input), "https://blast.fun").searchParams;
    requests.push(ids);
    const old = answer([a], 61_000, 1);
    return Response.json({ ...answer(ids.getAll("presale")), row_clocks: {
      [a]: { as_of: old.as_of, clock_ms: old.clock_ms },
    } });
  };
  const page = await client.fetchQuery(quotes(a, b));
  assert.equal(page.as_of.checkpoint, 1);
  await client.fetchQuery(quotes(a));
  assert.deepEqual(requests.map(q => q.getAll("presale")), [[a, b], [a]]);
  const state = { data: answer([a], 55_000), dataUpdatedAt: now, dataUpdateCount: 2, errorUpdatedAt: 0, errorUpdateCount: 0 };
  assert.ok(marketPoll({ state }) <= 17_000);
  assert.ok(marketPoll({ state: { ...state, errorUpdatedAt: now + 1 } }) >= 60_000);
});


/** Holds each answer until the test lets it go, and drops one its reader aborted, as the browser does. */
function heldAnswers({ requests, answer }: ReturnType<typeof marketClient>) {
  const held: (() => void)[] = [];
  globalThis.fetch = (input, init) => new Promise((resolve, reject) => {
    const ids = new URL(String(input), "https://blast.fun").searchParams;
    requests.push(ids);
    init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
    held.push(() => resolve(Response.json(answer(ids.getAll("presale")))));
  });
  return { release: () => held.splice(0).forEach(go => go()) };
}

const strip = (...ids: string[]) => recentCoinsQuery(ids);
const landed = () => new Promise(resolve => setImmediate(resolve));

test("a strip that replaces another before its answer asks only for the coin nobody asked for", async t => {
  const market = marketClient(t);
  const { release } = heldAnswers(market);
  const before = market.client.fetchQuery(strip(a, b));
  const after = market.client.fetchQuery(strip(b, c));
  assert.deepEqual(market.requests.map(q => q.getAll("presale")), [[a, b], [c]]);
  release();
  assert.deepEqual((await before).coins.map(row => row.coin_type), [a, b]);
  assert.deepEqual((await after).coins.map(row => row.coin_type), [b, c]);
});

test("a page left before its list answered still leaves the answer for the next page", async t => {
  const market = marketClient(t);
  const { release } = heldAnswers(market);
  new QueryObserver(market.client, strip(a, b)).subscribe(() => undefined)();
  release();
  await landed();
  const next = await market.client.fetchQuery(strip(a));
  assert.deepEqual(market.requests.map(q => q.getAll("presale")), [[a, b]]);
  assert.equal(next.coins[0]?.coin_type, a);
});

test("news on Home ends a left strip's read: neither its answer on the way nor its late rows count for the next strip", async t => {
  const market = marketClient(t);
  const { release } = heldAnswers(market);
  new QueryObserver(market.client, strip(a, b)).subscribe(() => undefined)();
  await invalidateAfter(market.client, { kind: "home-live" });
  const next = market.client.fetchQuery(strip(b, c));
  release();
  await next;
  await landed();
  const later = market.client.fetchQuery(strip(a));
  release();
  await later;
  assert.deepEqual(market.requests.map(q => q.getAll("presale")), [[a, b], [b, c], [a]]);
});

test("a strip still on screen when Home brings news keeps its read, and the next strip asks anew", async t => {
  const market = marketClient(t);
  const { release } = heldAnswers(market);
  const leave = new QueryObserver(market.client, strip(a, b)).subscribe(() => undefined);
  t.after(leave);
  void invalidateAfter(market.client, { kind: "home-live" });
  const next = market.client.fetchQuery(strip(b, c));
  assert.deepEqual(market.requests.map(q => q.getAll("presale")), [[a, b], [b, c]]);
  release();
  assert.deepEqual((await next).coins.map(row => row.coin_type), [b, c]);
});

test("the coin page's answer survives another reader closing and a failed first try, and is null when the read fails", async t => {
  const market = marketClient(t);
  const { release } = heldAnswers(market);
  const pressed = coinPageAnswer(market.client, { coinType: a });
  new QueryObserver(market.client, coinPageQuery({ coinType: a })).subscribe(() => undefined)();
  release();
  assert.equal((await pressed)?.coins[0]?.coin_type, a);
  assert.equal(market.requests.length, 1);
  const answers = [Response.json({ error: { code: "unavailable" } }, { status: 503 }), Response.json(market.answer([b], 61_000)),
    Response.json({ error: { code: "not_found" } }, { status: 404 })];
  globalThis.fetch = async () => answers.shift()!;
  assert.equal((await coinPageAnswer(market.client, { coinType: b }))?.coins[0]?.coin_type, b);
  assert.equal(await coinPageAnswer(market.client, { coinType: c }), null);
});

// This fails if a coin page left for minutes waits for its minute poll on return: its day open has rolled by then, so
// the header would show no 24h move until that poll.
test("coming back to a coin page reads its figures again at once, never after a quick switch or a failed read", async t => {
  const { client, requests, answer } = marketClient(t);
  // As the app's own client: no read on return unless a query asks for it.
  client.setDefaultOptions({ queries: { refetchOnWindowFocus: false } });
  client.mount();
  t.after(() => { client.unmount(); focusManager.setFocused(undefined); });
  const settled = () => new Promise(resolve => setTimeout(resolve, 20));
  const comeBack = async () => { focusManager.setFocused(false); focusManager.setFocused(true); await settled(); };
  for (const page of [coinPageQuery({ coinType: a }), coinPageQuery({ coinType: a, presaleId: b })]) {
    requests.length = 0;
    client.setQueryData<unknown>(page.queryKey, answer([a]), { updatedAt: Date.now() - 300_000 });
    const observer = new QueryObserver(client, { ...page, refetchOnMount: false, retry: false });
    const stop = observer.subscribe(() => undefined);
    await settled();
    assert.equal(requests.length, 0);
    await comeBack();
    assert.equal(requests.length, 1, "back after five minutes");
    await comeBack();
    assert.equal(requests.length, 1, "a quick switch");
    // Within five seconds of an answer none is asked for, even one that arrived already expired.
    const { state } = client.getQueryCache().find({ queryKey: page.queryKey })!;
    const now = t.mock.method(Date, "now", () => state.dataUpdatedAt + 4_999);
    assert.equal(readOnReturn({ state }), false);
    now.mock.mockImplementation(() => state.dataUpdatedAt + 5_000);
    assert.equal(readOnReturn({ state }), true);
    now.mock.restore();
    const query = client.getQueryCache().find({ queryKey: page.queryKey })!;
    query.setState({ dataUpdatedAt: Date.now() - 300_000, errorUpdatedAt: Date.now() - 1_000 });
    await comeBack();
    assert.equal(requests.length, 1, "after a failed read the poll decides");
    stop();
  }
});

test("a strip whose figures ran out asks the server again, never its own last answer", async t => {
  const market = marketClient(t);
  globalThis.fetch = async input => {
    const params = new URL(String(input), "https://blast.fun").searchParams;
    market.requests.push(params);
    return Response.json(market.answer(params.getAll("presale"), 61_000));
  };
  await market.client.fetchQuery(strip(a, b));
  await market.client.fetchQuery(strip(a, b));
  assert.deepEqual(market.requests.map(q => q.getAll("presale")), [[a, b], [a, b]]);
});

test("a failed answer is not kept: the next strip asks for its coins again", async t => {
  const { client, requests, answer } = marketClient(t);
  const works = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ error: { code: "unavailable" } }, { status: 503 });
  const once = (...ids: string[]) => client.fetchQuery({ ...strip(...ids), retry: false });
  const [first, second] = await Promise.allSettled([once(a, b), once(b)]);
  assert.deepEqual([first.status, second.status], ["rejected", "rejected"]);
  globalThis.fetch = works;
  // Another list: TanStack marks a failed one old, so the same list would ask again anyway.
  assert.deepEqual((await once(b, c)).coins, answer([b, c]).coins);
  assert.deepEqual(requests.map(q => q.getAll("presale")), [[b, c]]);
});

test("a mixed legacy miss cannot suppress a later explicit pre-catalog lookup", async t => {
  const { client, requests, answer } = marketClient(t);
  const exact = trackedPoolCoins().find(row => "trackingStartedAtMs" in row)!.coinType;
  client.setQueryData<unknown>(coinsByIdsQuery([exact, b], "24h", undefined, "market").queryKey, { ...answer([b]), missing: [exact] });
  const result = await client.fetchQuery(quotes(exact));
  assert.deepEqual(requests.map(q => q.getAll("presale")), [[exact]]);
  assert.equal(result.coins[0]?.coin_type, exact);
});

test("reopening the same saved list checks each original expiry before skipping HTTP", async t => {
  const { client, requests, answer, now } = marketClient(t);
  let current = now;
  t.mock.method(Date, "now", () => current);
  client.setQueryData<unknown>(followedFiguresQuery([a], "24h").queryKey, answer([a], 59_000));
  client.setQueryData<unknown>(followedFiguresQuery([b], "24h").queryKey, answer([b]));
  client.setQueryData<unknown>(followedFiguresQuery([c], "24h").queryKey, { ...answer([], 9_000), missing: [c], excluded: [] });
  const options = followedFiguresQuery([a, b, c], "24h");
  await client.fetchQuery(options);
  assert.equal(requests.length, 0);
  current += 2_000;
  await client.fetchQuery(options);
  assert.deepEqual(requests.map(q => q.getAll("presale")), [[a, c]]);
});

test("test exclusions survive per-coin cache reuse without removing ordinary misses", async t => {
  const b = "0x" + "b".repeat(64) + "::b::B";
  const c = "0x" + "c".repeat(64);
  const { client, requests, answer } = marketClient(t);
  globalThis.fetch = async input => {
    const params = new URL(String(input), "https://blast.fun").searchParams;
    requests.push(params);
    return Response.json({ ...answer([a]), missing: [b, c], excluded: [b] });
  };
  client.setQueryData<unknown>(coinsByIdsQuery([b], "24h", undefined, "row").queryKey, { ...answer([]), missing: [b] });
  const page = await client.fetchQuery(quotes(a, b, c));
  assert.deepEqual(requests[0]?.getAll("presale"), [a, b, c]);
  assert.deepEqual(page.excluded, [b]);
  assert.equal(requests[0]?.get("visibility"), "1");
  const reused = await client.fetchQuery(quotes(c, b));
  assert.deepEqual(reused.missing, [c, b]);
  assert.deepEqual(reused.excluded, [b]);
  assert.equal(requests.length, 1);
});
