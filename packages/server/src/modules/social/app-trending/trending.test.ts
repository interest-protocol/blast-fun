import assert from "node:assert/strict";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";

import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { createPublicReadCache } from "@blast/core/lib/public-read-cache.ts";
import type { RedisCommands } from "@blast/core/lib/redis.ts";
import { APP_PERP_LINE_POINTS, type AppPerpMarket } from "@blast/core/modules/social/contracts/app-perps.ts";
import { appTrendingSchema, type AppTrending } from "@blast/core/modules/social/contracts/app-trending.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";

import type { SocialRequestContext, SocialRouteKit } from "../route-kit/route.ts";
import type { SharedPublicRead } from "../read-cache.ts";
import type { ListedRow } from "./listed.ts";
import { createTrendingLists, type TrendingListsDependencies } from "./lists.ts";
import { createTrendingRoute } from "./route.ts";

const NOW = 1_798_415_040_000;
const MINUTE = 60_000;
const id = (place: number) => `0x${place.toString(16).padStart(64, "0")}`;
const firstTypes = [SUI_COIN_TYPE, ...[1, 2, 3, 4].map((n) => `${id(n)}::listed::COIN`)];
const perpId = (place: number) => `aftermath:${id(place)}`;
const perp = (place: number, volume: string | null): AppPerpMarket => ({
  market_id: perpId(place), venue: "aftermath", symbol: `P${place}`, name: `Perp ${place}`, logo_url: null, category: "crypto", price_usd: "0.5", mark_price_usd: "0.5", price_at_ms: NOW, stale: false,
  change_24h_bps: -88, volume_24h_usd: volume, open_interest_usd: null, longs_share_bps: null, longs_count: null, shorts_count: null, longs_count_of: "open_positions", longs_at_ms: null,
  min_leverage: 1, max_leverage: 15, min_size_usd: "1.00", maintenance_bps: null, max_size_usd: null, win_limit: null, funding_bps_hour: null, venue_fee_bps: "4.5", status: "open", closes_at_ms: null, force_close: false,
  can_open: false, can_close: true, can_increase: false, can_add_margin: true, can_close_part: true, refusal: { code: "perps_off" },
});
const coin = (place: number, traders: number, dollars: string | null) => ({ launch_id: id(place), coin_type: `${id(place)}::m::M`, symbol: `C${place}`, windows: { "24h": { traders, volume_usd: dollars, buys: 1 } } });
type Coin = ReturnType<typeof coin>;
const large = (symbol: string, type: string): ListedRow => ({ kind: "large_coin", coin_type: type, symbol, name: symbol, logo_url: null, price_usd: "1.5", price_at_ms: NOW, change_24h_bps: 12, people_24h: null });
const kit = { route: (_spec: unknown, handler: (context: SocialRequestContext) => Promise<Response>) => (request: Request) => handler({ request, json: (body: unknown) => Response.json(body) } as SocialRequestContext) } as unknown as SocialRouteKit;

/** Some servers with one Redis, one blast-infra and one clock. */
function world() {
  let ms = NOW;
  const state = { coins: [] as Coin[], listed: ["SUI", "BTC", "ETH", "WAL", "DEEP"].map((symbol, i) => large(symbol, firstTypes[i]!)), listedAway: false, listedSlowMs: 0, perps: [perp(901, "10.00"), perp(902, "5000.00")], coinsAway: false, rowsAway: false, perpsAway: false, parchmentAway: false, storeAway: false, storeSlow: false, storeHangs: false, linesAway: false };
  const asked: string[] = [];
  const values = new Map<string, { value: string; untilMs: number }>();
  const redis: RedisCommands = {
    async execute(ask) {
      const [command, key, value, ...how] = ask;
      if (state.storeAway) throw new Error("away");
      if (state.storeSlow) await delay(250);
      if (state.storeHangs) await new Promise(() => undefined);
      if (command === "MGET") return ask.slice(1).map((name) => { const kept = values.get(name); return kept && ms < kept.untilMs ? kept.value : null; });
      const there = values.get(key!);
      const isThere = there !== undefined && ms < there.untilMs;
      if (command === "GET") return isThere ? there.value : null;
      assert.equal(command, "SET");
      assert.equal(how.at(-2), "PX");
      if (how[0] === "NX" && isThere) return null;
      values.set(key!, { value: value!, untilMs: ms + Number(how.at(-1)) });
      return "OK";
    },
  };
  const readCoins = async (path: string) => {
    asked.push(path);
    if (state.coinsAway) throw new Error("away");
    const query = new URL(path, "https://infra.test").searchParams;
    const types = query.get("coin_types")?.split(",");
    if (types && state.rowsAway) throw new Error("away");
    if (types) return JSON.stringify({ coins: state.coins.filter(({ coin_type: type }) => types.includes(type)) });
    assert.deepEqual([query.has("offset"), query.get("limit")], [false, "100"]);
    return JSON.stringify({ coins: state.coins.slice(0, 100) });
  };
  const readListed = async () => { listedReads += 1; if (state.listedSlowMs > 0) await delay(state.listedSlowMs); if (state.listedAway) throw new Error("away"); return state.listed; };
  let listed = 0;
  let listedReads = 0;
  const list = async () => { listed += 1; if (state.perpsAway) throw new Error("away"); return { markets: state.perps, missing: state.parchmentAway ? ["parchment" as const] : [], readAtMs: ms }; };
  const perps: ReturnType<TrendingListsDependencies["perps"]> = {
    list, heldList: async () => null,
    lines: async () => { if (state.linesAway) throw new Error("away"); return { from_ms: NOW, step_ms: 900_000, lines: [{ market_id: perpId(902), prices_usd: Array.from({ length: APP_PERP_LINE_POINTS }, (_, point) => (point < 3 ? null : String(point))) }] }; },
  };
  const server = (stored = true, read = readCoins, shared: SharedPublicRead = (_key, load) => load(), venues: ReturnType<TrendingListsDependencies["perps"]> = perps, readHome?: TrendingListsDependencies["readHome"]) => {
    const lists = createTrendingLists({ firstTypes, readHome, readCoins: read, readListed, perps: () => venues, store: stored ? { redis, namespace: "t" } : null, signingKey: "k", shared, now: () => ms });
    const route = createTrendingRoute({ kit, lists: () => lists }) as unknown as (request: Request) => Promise<Response>;
    const get = async (query = ""): Promise<AppTrending> => appTrendingSchema.parse(await (await route(new Request(`https://blast.fun/api/social/app/trending${query}`))).json());
    return Object.assign(get, { keepReady: () => lists.keepReady(), largeCoins: lists.largeCoins, firstNow: lists.firstNow, atNow: lists.atNow });
  };
  return { state, asked, perps, perpsAsked: () => listed, listedAsked: () => listedReads, values, readCoins, server, later: (by: number) => { ms += by; } };
}
const names = ({ items }: AppTrending) => items.map((item) => (item.kind === "coin" ? (item["symbol"] as string) : item.symbol));
/** Lets a read that nobody waits for end. */
const settle = () => delay(30);
const fails = (code: string) => (error: unknown) => error instanceof SocialRouteError && error.code === code;

test("what enough people traded comes first, and then a perp and a coin take turns", async () => {
  const { state, server, asked } = world();
  state.coins = [coin(1, 4, "9000.5"), coin(2, 7, "10"), coin(3, 7, "20"), coin(4, 30, null), coin(5, 1, "1"), coin(6, 0, null)];
  const page = await server()("?ungraduated=suipump,blast");
  assert.deepEqual(names(page), ["C4", "C3", "C2", "P902", "SUI", "P901", "BTC", "ETH", "WAL", "DEEP", "C1", "C5"]);
  assert.deepEqual([page.next_cursor, page.missing, page.missing_venues, page.made_ms], [null, [], [], NOW]);
  assert.equal(asked[0], "/v1/pads/coins?sort=volume&ungraduated=blast%2Csuipump&limit=100");
  assert.deepEqual(page.items.slice(0, 5).map(({ people_24h: people }) => people), [30, 7, 7, null, null]);
  const [other, first] = [page.items.find((item) => item.kind === "perp" && item.symbol === "P901"), page.items[3]!];
  assert.ok(first.kind === "perp" && other?.kind === "perp");
  assert.deepEqual([first.line!.from_ms, first.line!.step_ms, first.line!.prices_usd.length, first.line!.prices_usd[0], first.line!.prices_usd.at(-1)], [NOW + 2 * 900_000, 2_700_000, 32, null, "95"]);
  assert.deepEqual([other.line, other.change_24h_bps, other.max_leverage, other.refusal], [null, -88, 15, { code: "perps_off" }]);
});

test("every coin of Blast's list is there once, behind what people traded, and none without its price", async () => {
  const { state, server, later } = world();
  state.perps = [];
  state.coins = [coin(1, 9, "5"), coin(2, 2, "5"), coin(3, 0, null)];
  const [gold, dollar] = [large("XAUM", `${id(50)}::g::G`), large("USDY", `${id(51)}::d::D`)];
  state.listed = [...state.listed.slice(0, 2).reverse(), gold, large("C1", state.coins[0]!.coin_type), dollar];
  const get = server();
  const page = await get();
  assert.deepEqual(names(page), ["C1", "SUI", "BTC", "C2", "XAUM", "USDY"]);
  assert.deepEqual(page.items[4], gold);
  // One loses its price: it goes, also from a list that somebody reads on in.
  state.listed = state.listed.filter((row) => row !== gold);
  later(MINUTE / 2);
  await get(`?cursor=${page.cursor}`);
  await settle();
  const again = await get(`?cursor=${page.cursor}`);
  assert.deepEqual([names(again), again.missing.includes("coins")], [["C1", "SUI", "BTC", "C2", "USDY"], true]);
  later(MINUTE);
  await get();
  assert.deepEqual(names(await get()), ["C1", "SUI", "BTC", "C2", "USDY"]);
});

test("without the prices of Blast's list the others still show, and the last prices serve for a minute", async () => {
  const { state, server, later } = world();
  state.coins = [coin(1, 9, "5")];
  const warm = server();
  await warm();
  state.listedAway = true;
  later(40_000);
  assert.deepEqual(names(await warm()), ["C1", "P902", "SUI", "P901", "BTC", "ETH", "WAL", "DEEP"]);
  later(3 * MINUTE);
  const page = await warm();
  assert.deepEqual([names(page), page.missing], [["C1", "P902", "P901"], ["coins"]]);
  assert.deepEqual(names(await server()()), names(page));
  state.listedAway = false;
  later(21_000);
  await warm();
  await settle();
  assert.deepEqual((await warm()).missing, []);
});

test("listed prices that come late make the minute whole, and a coin of both lists stays while its launchpad is away", async () => {
  const { state, server, later } = world();
  state.coins = Array.from({ length: 21 }, (_, place) => coin(place + 1, 90 - place, "5"));
  state.listed = [...state.listed, large("OWN", state.coins[0]!.coin_type)];
  state.listedSlowMs = 1_600;
  const get = server();
  assert.deepEqual((await get()).missing, ["coins"]);
  await delay(1_000);
  later(6_000);
  await get();
  await settle();
  const whole = await get();
  assert.deepEqual([whole.missing, names(whole)[0]], [[], "C1"]);
  state.rowsAway = true;
  state.listedSlowMs = 0;
  later(62_000);
  await get();
  await settle();
  const page = await get();
  assert.deepEqual([names(page).slice(0, 2), page.missing], [["OWN", "P902"], ["coins"]]);
});

test("pages stay in one order on every server while the list changes, with the figures of now", async () => {
  const { state, server, later } = world();
  state.coins = Array.from({ length: 150 }, (_, place) => coin(place + 1, 200 - place, "5"));
  const [one, two] = [server(), server()];
  const first = await one();
  assert.deepEqual([first.items.length, first.cursor.split("-")[1], first.next_cursor!.split("-")[1]], [20, "0", "20"]);
  later(2 * MINUTE);
  state.coins = [...state.coins].reverse().map((each) => ({ ...each, windows: { "24h": { ...each.windows["24h"], traders: 500 - each.windows["24h"].traders } } }));
  const seen = [...names(first)];
  for (let next = first.next_cursor; next; ) {
    const page = await two(`?cursor=${next}`);
    seen.push(...names(page));
    next = page.next_cursor;
  }
  assert.deepEqual([seen.length, new Set(seen).size, seen[20]], [107, 107, "C21"]);
  const again = await two(`?cursor=${first.cursor}`);
  assert.deepEqual([names(again), again.items[0]!.people_24h, first.items[0]!.people_24h], [names(first), 300, 200]);
  assert.equal(names(await server()())[0], "C150", "a new list has the new order");
  later(15 * MINUTE);
  await assert.rejects(two(`?cursor=${first.next_cursor}`), fails("list_expired"));
});

test("servers that make different orders in one minute keep the first, and a cursor never means the other one", async () => {
  const { state, server, readCoins, later } = world();
  state.coins = Array.from({ length: 30 }, (_, place) => coin(place + 1, 100 - place, "5"));
  const turned = [...state.coins].reverse().map((each, place) => coin(Number(BigInt(each.launch_id)), 100 - place, "5"));
  let go = () => {};
  const waits = new Promise<void>((resolve) => { go = resolve; });
  const slow = server(true, async (path) => {
    if (!path.includes("sort=volume")) return readCoins(path);
    await waits;
    return JSON.stringify({ coins: turned });
  });
  const late = slow();
  const early = await server()();
  go();
  assert.deepEqual([(await late).cursor, names(await late)], [early.cursor, names(early)]);
  // Each one makes its own while Redis is away.
  later(2 * MINUTE);
  state.storeAway = true;
  const [mine, other] = [await server()(), await slow()];
  assert.notEqual(mine.cursor, other.cursor);
  await assert.rejects(server()(`?cursor=${mine.next_cursor}`), fails("service_unavailable"), "it can't say whether the list is still there");
  state.storeAway = false;
  await assert.rejects(server()(`?cursor=${mine.next_cursor}`), fails("list_expired"));
  assert.equal(names(await slow(`?cursor=${other.next_cursor}`))[0], "C10");
});

test("an order in the store that nobody signed, or that is too old, isn't used", async () => {
  const { state, server, values, later } = world();
  state.coins = Array.from({ length: 30 }, (_, place) => coin(place + 1, 10, "5"));
  const { next_cursor: next } = await server()();
  assert.equal((await server()(`?cursor=${next}`)).items.length, 17);
  const key = [...values.keys()].find((name) => name.includes(":order:"))!;
  const { value, untilMs } = values.get(key)!;
  values.set(key, { value: value.replace("::sui::SUI", "::sui::BTC"), untilMs });
  await assert.rejects(server()(`?cursor=${next}`), fails("list_expired"));
  values.set(key, { value, untilMs: Infinity });
  later(15 * MINUTE);
  await assert.rejects(server()(`?cursor=${next}`), fails("list_expired"));
});

test("the perps show when the coins' rows can't be read, in a list that goes on", async () => {
  const { state, server, later } = world();
  state.coins = Array.from({ length: 60 }, (_, place) => coin(place + 1, 200 - place, "5"));
  state.perps = Array.from({ length: 30 }, (_, place) => perp(901 + place, String(100 - place)));
  const whole = await server()();
  later(10_000);
  state.rowsAway = true;
  const page = await server()();
  assert.deepEqual([page.missing, names(page).slice(0, 3), page.made_ms, page.cursor === whole.cursor], [["coins"], ["P901", "SUI", "P902"], whole.made_ms, false]);
  assert.deepEqual([names(await server()(`?cursor=${page.next_cursor}`)).length, names(await server()(`?cursor=${page.cursor}`))], [15, names(page)]);
  state.rowsAway = false;
  assert.equal(names(await server()(`?cursor=${whole.next_cursor}`))[0], "C21", "the whole one is as it was");
  assert.equal((await server()()).cursor, whole.cursor);
});

test("with perps off a cold page can show ranked coins while their lines are still loading", async () => {
  const { state, server, readCoins, asked } = world();
  state.coins = Array.from({ length: 25 }, (_, i) => coin(i + 1, 50 - i, "5"));
  const slow = async (path: string) => {
    const rows = path.includes("coin_types=");
    await delay(rows ? 1_278 : 1_032);
    const text = await readCoins(path);
    if (!rows) return text;
    return JSON.stringify({ coins: JSON.parse(text).coins.map((row: Coin) => ({ ...row, price_usd_line: ["1"] })) });
  };
  const first = server(true, slow, undefined, null);
  const page = await first();
  assert.equal(page.items.length, 20);
  assert.deepEqual(page.missing, ["perps"]);
  assert.equal(names(page)[0], "C1");
  assert.ok(page.next_cursor);
  const other = server(true, slow, undefined, null);
  const next = await other(`?cursor=${page.next_cursor}`);
  assert.equal(names(next)[0], "C21");
  assert.deepEqual(next.missing, ["perps"]);
  const warm = await first();
  assert.equal(warm.cursor, page.cursor);
  const row = warm.items[0];
  assert.ok(row?.kind === "coin");
  assert.deepEqual(row["price_usd_line"], ["1"]);
  assert.equal(asked.length, 3);
  assert.equal(asked.filter(path => !path.includes("coin_types=")).length, 1);
});

test("a slow blast-infra leaves time for the perps", async () => {
  const { server } = world();
  const page = await server(true, () => new Promise(() => undefined))();
  assert.deepEqual([page.missing, names(page)[0]], [["coins"], "P902"]);
});

test("while an order would lack something the whole one of the minute before serves, and a warm server takes the next whole one", async () => {
  const { state, server, later } = world();
  state.coins = Array.from({ length: 25 }, (_, place) => coin(place + 1, 90 - place, "5"));
  state.perpsAway = true;
  const warm = server();
  const half = await warm();
  assert.deepEqual([half.missing, half.missing_venues, names(half)[0]], [["perps"], ["aftermath", "parchment"], "C1"]);
  state.perpsAway = false;
  assert.equal((await server()()).cursor, half.cursor, "everybody has the same half for some seconds");
  later(21_000);
  await warm();
  await settle();
  const whole = await warm();
  assert.deepEqual(whole.missing, []);
  later(MINUTE);
  state.perpsAway = true;
  const kept = await server()();
  assert.deepEqual([kept.cursor, kept.missing], [whole.cursor, []], "its first page has no perp");
  state.perpsAway = false;
  later(MINUTE);
  await server()();
  later(MINUTE);
  state.coinsAway = true;
  const perpsOnly = await server()();
  assert.deepEqual([perpsOnly.missing, names(perpsOnly).slice(0, 3)], [["coins"], ["P902", "SUI", "P901"]]);
  later(3 * MINUTE);
  state.perpsAway = true;
  await assert.rejects(server()(), fails("service_unavailable"));
});

test("a server that made a part takes the whole order that another one made meanwhile", async () => {
  const { state, server, readCoins } = world();
  state.coins = [coin(1, 9, "5")];
  let fail: (error: Error) => void = () => undefined;
  const slow = server(true, (path) => (path.includes("sort=volume") ? new Promise((_, reject) => { fail = reject; }) : readCoins(path)));
  const late = slow();
  const whole = await server()();
  fail(new Error("away"));
  assert.equal((await late).cursor, whole.cursor);
});

test("blast-infra gets only some reads at a time from one server", async () => {
  const { server, asked } = world();
  const get = server(true, async (path) => { asked.push(path); return new Promise(() => undefined); });
  const pads = ["blast", "suipump", "popular", "perpsplexity"];
  const choices = Array.from({ length: 15 }, (_, bits) => pads.filter((_pad, place) => ((bits + 1) >> place) & 1).join(","));
  await Promise.all(choices.map((choice) => get(`?ungraduated=${choice}`).catch(() => null)));
  assert.equal(asked.length, 8);
});

test("a venue that goes away after the order was made is named", async () => {
  const { state, server, later } = world();
  const first = await server()();
  assert.deepEqual([first.missing, first.missing_venues], [[], []]);
  state.perps = state.perps.slice(0, 1);
  later(10_000);
  const page = await server()(`?cursor=${first.cursor}`);
  assert.deepEqual([page.missing, page.missing_venues, names(page).includes("P902")], [["perps"], ["aftermath"], false]);
});

test("nothing that can be read is asked for again only after a rest", async () => {
  const { state, server, asked, later } = world();
  [state.coinsAway, state.perpsAway] = [true, true];
  const get = server();
  await assert.rejects(get(), fails("service_unavailable"));
  const before = asked.length;
  await assert.rejects(get(), fails("service_unavailable"));
  assert.equal(asked.length, before);
  later(2_000);
  await assert.rejects(get(), fails("service_unavailable"));
  assert.ok(asked.length > before);
});

test("people who wait for a slow list fill only their own places, and give them back", async () => {
  const { server } = world();
  const get = server(true, () => new Promise(() => undefined));
  const pads = ["blast", "suipump", "popular", "perpsplexity"];
  let answered = 0;
  const waiting = Array.from({ length: 4 }, () => get().then(() => { answered += 1; }));
  await assert.rejects(get(), fails("service_unavailable"));
  assert.equal(answered, 0, "the others still wait");
  await Promise.all(waiting);
  // Another choice isn't here yet, so this one has to wait too.
  await get(`?ungraduated=${pads[1]}`);
});

test("one market that is away doesn't take the others with it while the coins are away too", async () => {
  const { state, server, later } = world();
  state.coins = [coin(1, 9, "5")];
  await server()();
  later(10_000);
  state.rowsAway = true;
  state.perps = state.perps.slice(1);
  const page = await server()();
  assert.deepEqual([page.missing, page.missing_venues, names(page)], [["coins", "perps"], ["aftermath"], ["P902", "SUI", "BTC", "ETH", "WAL", "DEEP"]]);
});

test("coins' rows that always come late are there for the next one who asks", async () => {
  const { state, server, readCoins, later } = world();
  state.coins = [coin(1, 9, "5")];
  const get = server(true, async (path) => { if (path.includes("coin_types")) await delay(600); return readCoins(path); });
  assert.deepEqual((await get()).missing, ["coins"]);
  await delay(150);
  for (let time = 0; time < 3; time += 1) {
    later(5_500);
    const page = await get();
    assert.deepEqual([page.missing, names(page)[0]], [[], "C1"]);
    await delay(650);
  }
});

test("a slow store and slow coins together still leave an answer in time", async () => {
  const { state, server, readCoins } = world();
  state.storeSlow = true;
  const page = await server(true, (path) => (path.includes("sort=volume") ? new Promise(() => undefined) : readCoins(path)))();
  assert.deepEqual([page.missing, names(page)[0]], [["coins"], "P902"]);
});

test("a slow store, slow coins and slow listed prices still leave the perps in time, in a list of the minute before", async () => {
  const { state, server, readCoins, later } = world();
  state.coins = Array.from({ length: 25 }, (_, place) => coin(place + 1, 90 - place, "5"));
  await server()();
  later(MINUTE);
  [state.storeSlow, state.listedSlowMs] = [true, 5_000];
  const never = () => new Promise<never>(() => undefined);
  const page = await server(true, (path) => (path.includes("coin_types") ? never() : readCoins(path)))();
  assert.deepEqual([page.missing, names(page)[0]], [["coins"], "P902"]);
});

test("while coins fail and Redis is away, blast-infra is asked once in a rest, however often people ask", async () => {
  const { state, server, asked, later } = world();
  [state.storeAway, state.coinsAway] = [true, true];
  const get = server();
  for (let time = 0; time < 10; time += 1) { await get(); await settle(); later(100); }
  assert.equal(asked.length, 1);
});

/** The production cache with a store of its own. */
function sharedCache() {
  const kept = new Map<string, string>();
  const redis: RedisCommands = { async execute(ask) {
    if (ask[0] === "GET") return kept.get(ask[1]!) ?? null;
    if (ask[0] === "SET") { if (kept.has(ask[1]!)) return null; kept.set(ask[1]!, ask[2]!); return "OK"; }
    if (ask[2] === "2") { kept.set(ask[4]!, ask[6]!); kept.delete(ask[3]!); return 1; }
    kept.delete(ask[3]!);
    return 1;
  } };
  return () => createPublicReadCache(redis, "t", "s".repeat(32));
}

test("all servers share one read of the coins", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: NOW });
  const { state, server, asked } = world();
  state.coins = [coin(1, 9, "5")];
  const cache = sharedCache();
  const pages = await Promise.all(Array.from({ length: 4 }, () => server(true, undefined, cache())()));
  assert.deepEqual([new Set(pages.map(({ cursor }) => cursor)).size, asked.length], [1, 2], "one for the order and one for its rows");
});

test("a phone that comes to another server each time sees coins whose rows always come late", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: NOW });
  const { state, server, readCoins, later } = world();
  state.coins = [coin(1, 9, "5")];
  const cache = sharedCache();
  const servers = Array.from({ length: 4 }, () => server(true, async (path) => { if (path.includes("coin_types")) await delay(550); return readCoins(path); }, cache()));
  const seen: boolean[] = [];
  for (let time = 0; time < 10; time += 1) {
    seen.push(names(await servers[time % 4]!()).includes("C1"));
    await delay(120);
    later(5_500);
    context.mock.timers.tick(5_500);
  }
  assert.deepEqual(seen.slice(4), Array.from({ length: 6 }, () => true), JSON.stringify(seen));
});

test("coins that come after their time still make the minute whole for everybody", async () => {
  const { state, server, readCoins, later } = world();
  state.coins = [coin(1, 9, "5")];
  const late = server(true, async (path) => { if (path.includes("sort=volume")) await delay(800); return readCoins(path); });
  assert.deepEqual((await late()).missing, ["coins"]);
  await delay(150);
  later(6_000);
  const other = await server(true, async (path) => { assert.ok(path.includes("coin_types"), "the order is there"); return readCoins(path); })();
  await late();
  await settle();
  assert.deepEqual([other.missing, names(other)[0], (await late()).cursor], [[], "C1", other.cursor]);
});

test("many people on a page that is read again get the rows before, at once", async () => {
  const { state, server, readCoins, later } = world();
  state.coins = Array.from({ length: 20 }, (_, place) => coin(place + 1, 90 - place, "5"));
  let slow = false;
  const get = server(true, async (path) => { if (slow) await delay(150); return readCoins(path); });
  await get();
  slow = true;
  later(6_000);
  const pages = await Promise.all(Array.from({ length: 40 }, () => get()));
  assert.ok(pages.every(({ items, missing }) => items.length === 20 && missing.length === 0));
});

test("the markets of a page that people look at don't get old", async () => {
  const { server, perps, later } = world();
  let age = Infinity;
  let slow = false;
  // Like the perps reads: kept for eleven seconds, and new ones are only read when somebody asks for the list.
  const venues = {
    ...perps!,
    list: async () => { if (slow) await delay(150); age = 0; return perps!.list(); },
    heldList: async () => (age < 11_000 ? perps!.list() : null),
  };
  const get = server(true, undefined, undefined, venues);
  const pass = (by: number) => { later(by); age += by; };
  await get();
  slow = true;
  for (let time = 0; time < 4; time += 1) { pass(5_000); await get(); await delay(170); }
  pass(5_000);
  const pages = await Promise.all(Array.from({ length: 40 }, () => get()));
  assert.ok(pages.every(({ missing }) => missing.length === 0));
});

test("while one half is slow, many people at once still get the other one", async () => {
  const { state, server, perps, readCoins, later } = world();
  state.coins = Array.from({ length: 12 }, (_, place) => coin(place + 1, 90 - place, "5"));
  const away = { coins: false, perps: false };
  const never = () => new Promise<never>(() => undefined);
  const venues = { ...perps!, list: () => (away.perps ? never() : perps!.list()), heldList: async () => (away.perps ? null : perps!.list()) };
  const crowd = async (get: (query?: string) => Promise<AppTrending>, query = "") => Promise.all(Array.from({ length: 40 }, () => get(query)));
  const get = server(true, (path) => (away.coins ? never() : readCoins(path)), undefined, venues);
  const { cursor } = await get();
  later(20_000);
  away.perps = true;
  for (const query of ["", `?cursor=${cursor}`]) {
    const pages = await crowd(get, query);
    assert.ok(pages.every((page) => names(page)[0] === "C1" && page.missing.join() === "perps"), query);
  }
  [away.perps, away.coins] = [false, true];
  assert.ok((await crowd(get)).every((page) => names(page)[0] === "C1" && page.missing.length === 0), "the last figures");
  later(62_000);
  await get();
  const perpsOnly = await crowd(get);
  assert.ok(perpsOnly.every((page) => names(page)[0] === "P902" && page.missing.join() === "coins"));
});

test("whoever finds no place never waits for the store", async () => {
  const { state, server, later } = world();
  state.coins = Array.from({ length: 30 }, (_, place) => coin(place + 1, 90 - place, "5"));
  const { next_cursor: next } = await server()();
  // A new process, and a warm one whose coins just went away.
  for (const [get, query, prepare] of [[server(), `?cursor=${next}`, () => undefined], [server(), "", () => { later(62_000); state.rowsAway = true; }]] as const) {
    if (query === "") await get();
    prepare();
    state.storeHangs = true;
    let waiting = 40;
    const asked = Array.from({ length: 40 }, () => get(query).catch(() => null).finally(() => { waiting -= 1; }));
    await settle();
    assert.ok(waiting <= 4, `${waiting} wait`);
    await Promise.all(asked);
    state.storeHangs = false;
  }
});

test("one coin that is away doesn't take the others with it", async () => {
  const { state, server, later } = world();
  state.coins = [coin(1, 9, "5"), coin(2, 8, "5")];
  state.perpsAway = true;
  const first = await server()();
  later(10_000);
  state.coins = state.coins.slice(1);
  const page = await server()();
  assert.deepEqual([page.cursor, page.missing, names(page)[0]], [first.cursor, ["perps", "coins"], "C2"]);
});

test("people who ask at once share one read of the venues", async () => {
  const { server, perpsAsked } = world();
  const get = server();
  await Promise.allSettled(Array.from({ length: 16 }, () => get()));
  assert.ok(perpsAsked() <= 2, String(perpsAsked()));
});

test("without the store a server reads on in its own lists, and a perp shows without its line", async () => {
  const { state, server } = world();
  state.coins = Array.from({ length: 40 }, (_, place) => coin(place + 1, 10, "5"));
  [state.storeAway, state.linesAway] = [true, true];
  const [one, two] = [server(), server(false)];
  const first = await one();
  const last = await one(`?cursor=${first.next_cursor!.replace(/\d+$/, "40")}`);
  assert.deepEqual([names(last)[0], last.items[0]!.kind === "perp" && last.items[0].line], ["P902", null]);
  await assert.rejects(two(`?cursor=${first.next_cursor}`), fails("list_expired"));
});

test("a wrong question is refused", async () => {
  const get = world().server();
  for (const bad of ["?cursor=1", `?cursor=29973584.9.${"a".repeat(24)}-0`, `?cursor=29973584.all.${"a".repeat(24)}-7`, "?cursor=29973584.all-0", "?ungraduated=", "?ungraduated=other", "?cursor=a&cursor=b"]) await assert.rejects(get(bad), fails("invalid_parameter"));
});

test("a cold phone can page across servers after a long idle with only the shared ranking ready", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: NOW });
  const { state, server, asked, later } = world();
  const cache = sharedCache();
  state.coins = Array.from({ length: 46 }, (_, i) => coin(i + 1, 60 - i, "5"));
  state.rowsAway = true;
  const [owner, follower] = [server(true, undefined, cache(), null), server(true, undefined, cache(), null)];
  const pass = (ms: number) => { later(ms); context.mock.timers.tick(ms); };
  pass(11 * MINUTE + 55_000);
  await owner.keepReady();
  pass(4_000);
  await follower.keepReady();
  state.coinsAway = true;
  const first = await follower();
  assert.deepEqual(names(first), state.coins.slice(0, 20).map(row => row.symbol));
  assert.deepEqual(first.missing, ["perps"]);
  assert.ok(first.next_cursor);
  pass(6_000);
  const second = await owner(`?cursor=${first.next_cursor}`);
  const refresh = await follower(`?cursor=${first.cursor}`);
  assert.deepEqual(names(second), state.coins.slice(20, 40).map(row => row.symbol));
  assert.deepEqual(names(refresh), names(first));
  assert.equal(asked.filter(path => !path.includes("coin_types=")).length, 1);
  pass(50_001);
  assert.ok((await follower(`?cursor=${first.cursor}`)).missing.includes("coins"), "followers keep the original read time");
});

test("coin-only preloading never reads filtered lists, perps or a fleet without storage", async () => {
  const { server, asked, perpsAsked } = world();
  await server().keepReady();
  await server(false, undefined, undefined, null).keepReady();
  assert.equal(asked.length, 0);
  assert.equal(perpsAsked(), 0);
  const ready = server(true, undefined, undefined, null);
  await Promise.all([ready.keepReady(), ready.keepReady()]);
  assert.deepEqual(asked, ["/v1/pads/coins?sort=volume&limit=100"]);
});

test("coin-only orders survive a minute change when the ranking fails and perps stay disabled", async () => {
  const { state, server, later } = world();
  state.coins = [coin(1, 9, "5")];
  const first = await server(true, undefined, undefined, null)();
  later(MINUTE);
  const next = await server(true, async path => {
    if (!path.includes("coin_types=")) throw new Error("ranking away");
    return JSON.stringify({ coins: state.coins });
  }, undefined, null)();
  assert.equal(next.cursor, first.cursor);
  assert.deepEqual(next.missing, ["perps"]);
  assert.deepEqual(names(next), names(first));
  assert.ok((await server()()).items.some(row => row.kind === "perp"));
});

test("four servers retry a failed preload only once per shared interval and recover together", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: NOW });
  const { state, server, asked, later } = world();
  const cache = sharedCache();
  const servers = Array.from({ length: 4 }, () => server(true, undefined, cache(), null));
  const tick = async (ms: number) => {
    later(ms);
    context.mock.timers.tick(ms);
    await Promise.all(servers.map(node => node.keepReady()));
  };
  state.coins = [coin(1, 9, "5")];
  state.coinsAway = true;
  await tick(0);
  await tick(5_000);
  assert.equal(asked.length, 1);
  state.coinsAway = false;
  await tick(5_000);
  assert.equal(asked.length, 2);
  state.coinsAway = true;
  for (const get of servers) assert.equal(names(await get())[0], "C1");
});

test("an unavailable preload lease skips scheduled work and leaves the normal reader usable", async () => {
  const { state, server, asked } = world();
  state.coins = [coin(1, 9, "5")];
  state.storeAway = true;
  const get = server(true, undefined, undefined, null);
  await get.keepReady();
  assert.equal(asked.length, 0);
  assert.equal(names(await get())[0], "C1");
});

test("a phone joining a skipped preload can immediately use the reader", async () => {
  const { state, server, asked } = world();
  state.coins = [coin(1, 9, "5")];
  const get = server(true, undefined, undefined, null);
  const acquire = server(true, undefined, undefined, null);
  await acquire.keepReady();
  const [, page] = await Promise.all([get.keepReady(), get()]);
  assert.equal(names(page)[0], "C1");
  assert.equal(asked.filter(path => !path.includes("coin_types=")).length, 2);
});

const homeCoin = (row: Coin, readMs = NOW) => ({
  readMs, checkpoint: 3,
  coin: { ...row, pad: "blast", status: "bonding", price_usd_line: ["0.75", ...Array<null>(32).fill(null)], past_line: { closes_bps: [10000] } },
});

test("signed-in pages reuse Home lines across servers without re-reading launchpads or losing newer prices", async () => {
  const { server, state, asked, later } = world();
  state.coins = Array.from({ length: 42 }, (_, i) => coin(i + 1, 60 - i, "5"));
  const home = new Map(state.coins.map(row => [row.launch_id, homeCoin(row)]));
  later(2_000);
  state.coins = state.coins.map(row => ({ ...row, price_usd: "0.91" }));
  state.rowsAway = true;
  const phone = () => server(true, undefined, undefined, null, async () => home);
  const first = await phone()();
  const next = await phone()(`?cursor=${first.next_cursor}`);
  later(5_000);
  const again = await phone()(`?cursor=${first.cursor}`);
  assert.equal(first.cursor, again.cursor);
  assert.deepEqual(names(first), names(again));
  assert.equal(new Set([...names(first), ...names(next)]).size, 40);
  for (const page of [first, next, again]) {
    assert.deepEqual(page.missing, ["perps"]);
    for (const item of page.items) {
      assert.ok(item.kind === "coin");
      assert.deepEqual(item["price_usd_line"], home.get(item.launch_id)?.coin.price_usd_line);
      assert.deepEqual(item["past_line"], { closes_bps: [10000] });
    }
  }
  assert.equal(first.items[0]?.kind === "coin" && first.items[0]["price_usd"], "0.91");
  assert.equal(asked.length, 1);
});

test("late, mismatched and incomplete Home lines leave only uncovered launches for the named read", async () => {
  const { server, state, asked } = world();
  const rows = [1, 2, 3, 4].map(n => coin(n, 10, "7"));
  state.coins = rows;
  const home = new Map(rows.map(row => [row.launch_id, homeCoin(row)]));
  home.get(id(2))!.coin.coin_type = rows[0]!.coin_type;
  home.get(id(3))!.coin.price_usd_line.pop();
  home.get(id(4))!.readMs -= MINUTE;
  const first = await server(true, undefined, undefined, null, async () => home)();
  assert.equal(first.items.length, 9);
  assert.deepEqual(new URL(asked[1]!, "https://infra.test").searchParams.get("coin_types")?.split(","), rows.slice(1).map(row => row.coin_type));
  assert.ok(first.items[0]?.kind === "coin" && first.items[0]["price_usd_line"]);
});

test("an unavailable Home cache still allows the ordinary line read", async () => {
  const { server, state, asked } = world();
  state.coins = [coin(1, 10, "7")];
  const first = await server(true, undefined, undefined, null, async () => { throw new Error("away"); })();
  assert.equal(names(first)[0], "C1");
  assert.match(asked[1]!, /coin_types=.*line=1/);
});

test("a busy follower can replay Home lines without waiting or resetting their age", async () => {
  const { server, state, later } = world();
  state.coins = Array.from({ length: 42 }, (_, i) => coin(i + 1, 60 - i, "5"));
  const home = new Map(state.coins.map(row => [row.launch_id, homeCoin(row)]));
  const owner = await server(true, undefined, undefined, null)();
  state.coinsAway = true;
  let pulls = 0;
  const follower = server(true, undefined, undefined, null, async () => {
    pulls += 1;
    if (pulls > 1) throw new Error("away");
    return home;
  });
  const first = await follower();
  assert.equal(first.cursor, owner.cursor);
  state.storeHangs = true;
  later(5_000);
  assert.deepEqual((await follower.firstNow(null))?.items, first.items);
  assert.deepEqual((await follower.atNow(first.cursor))?.items, first.items);
  assert.equal(pulls, 1);
  assert.deepEqual((await follower(`?cursor=${first.cursor}`)).items, first.items);
  later(10_000);
  assert.deepEqual((await follower.atNow(first.cursor))?.items, []);
});

test("a scheduled ranking has time for the reader while ordinary requests keep their deadline", async () => {
  const { server, state, readCoins } = world();
  state.coins = [coin(1, 9, "5")];
  const waits: number[] = [];
  const source = async (path: string, timeoutMs = 3_000) => {
    waits.push(timeoutMs);
    return readCoins(path);
  };
  await server(true, source, undefined, null).keepReady();
  await server(true, source, undefined, null)();
  assert.deepEqual(waits, [7_000, 3_000, 3_000]);
});

test("large coins read on a clock are there for the first person, with the time of their read", async () => {
  const { state, server, later, listedAsked } = world();
  const one = server();
  assert.deepEqual(await one.largeCoins(), { value: state.listed, readAtMs: NOW });
  state.listedSlowMs = 5_000;
  later(5_000);
  assert.deepEqual(names(await one()).filter((name) => name === "SUI"), ["SUI"]);
  assert.equal(listedAsked(), 1, "the page read nothing");
  later(6_000);
  assert.equal((await one.largeCoins()).readAtMs, NOW, "an answer that is being replaced keeps its own time");
  assert.equal(listedAsked(), 2);
});
