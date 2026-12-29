import assert from "node:assert/strict";
import test from "node:test";

import type { RedisCommands } from "@blast/core/lib/redis.ts";
import { APP_PERP_LINE_POINTS, type AppPerpMarket } from "@blast/core/modules/social/contracts/app-perps.ts";
import { appTrendingSchema, type AppTrending } from "@blast/core/modules/social/contracts/app-trending.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";

import type { SocialRequestContext, SocialRouteKit } from "../route-kit/route.ts";
import { createTrendingLists, type TrendingListsDependencies } from "./lists.ts";
import { createTrendingRoute } from "./route.ts";

const NOW = 1_798_415_040_000;
const MINUTE = 60_000;
const id = (place: number) => `0x${place.toString(16).padStart(64, "0")}`;
const perpId = (place: number) => `aftermath:${id(place)}`;
const perp = (place: number, volume: string | null): AppPerpMarket => ({
  market_id: perpId(place), venue: "aftermath", symbol: `P${place}`, name: `Perp ${place}`, logo_url: null, category: "crypto", price_usd: "0.5", mark_price_usd: "0.5", price_at_ms: NOW, stale: false,
  change_24h_bps: -88, volume_24h_usd: volume, open_interest_usd: null, longs_share_bps: null, longs_count: null, shorts_count: null, longs_count_of: "open_positions", longs_at_ms: null,
  min_leverage: 1, max_leverage: 15, min_size_usd: "1.00", maintenance_bps: null, max_size_usd: null, win_limit: null, funding_bps_hour: null, venue_fee_bps: "4.5", status: "open", closes_at_ms: null, force_close: false,
  can_open: false, can_close: true, can_increase: false, can_add_margin: true, can_close_part: true, refusal: { code: "perps_off" },
});
const coin = (place: number, traders: number, dollars: string | null) => ({ launch_id: id(place), coin_type: `${id(place)}::m::M`, symbol: `C${place}`, windows: { "24h": { traders, volume_usd: dollars, buys: 1 } } });
type Coin = ReturnType<typeof coin>;
const kit = { route: (_spec: unknown, handler: (context: SocialRequestContext) => Promise<Response>) => (request: Request) => handler({ request, json: (body: unknown) => Response.json(body) } as SocialRequestContext) } as unknown as SocialRouteKit;

/** Some servers with one Redis, one blast-infra and one clock. */
function world() {
  let ms = NOW;
  const state = { coins: [] as Coin[], perps: [perp(901, "10.00"), perp(902, "5000.00")], coinsAway: false, secondAway: false, movesAway: false, perpsAway: false, parchmentAway: false, storeAway: false, linesAway: false };
  const asked: string[] = [];
  const values = new Map<string, { value: string; untilMs: number }>();
  const redis: RedisCommands = {
    async execute([command, key, value, ...how]) {
      if (state.storeAway) throw new Error("away");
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
    if (types) return JSON.stringify({ coins: state.coins.filter(({ coin_type: type }) => types.includes(type)) });
    assert.ok(query.has("offset"));
    const from = Number(query.get("offset"));
    if (from > 0 && state.secondAway) throw new Error("away");
    if (from > 0 && state.movesAway) return JSON.stringify({ coins: state.coins.slice(100), next_offset: null });
    return JSON.stringify({ coins: state.coins.slice(from, from + 100), next_offset: from + 100 < state.coins.length ? from + 100 : null });
  };
  const list = async () => { if (state.perpsAway) throw new Error("away"); return { markets: state.perps, missing: state.parchmentAway ? ["parchment" as const] : [] }; };
  const perps: ReturnType<TrendingListsDependencies["perps"]> = {
    list, heldList: async () => (state.perpsAway ? null : list()),
    lines: async () => { if (state.linesAway) throw new Error("away"); return { from_ms: NOW, step_ms: 900_000, lines: [{ market_id: perpId(902), prices_usd: Array.from({ length: APP_PERP_LINE_POINTS }, (_, point) => (point < 3 ? null : String(point))) }] }; },
  };
  const server = (stored = true, read = readCoins) => {
    const lists = createTrendingLists({ readCoins: read, perps: () => perps, store: stored ? { redis, namespace: "t" } : null, signingKey: "k", shared: (_key, load) => load(), now: () => ms });
    const route = createTrendingRoute({ kit, lists: () => lists }) as unknown as (request: Request) => Promise<Response>;
    return async (query = ""): Promise<AppTrending> => appTrendingSchema.parse(await (await route(new Request(`https://blast.fun/api/social/app/trending${query}`))).json());
  };
  return { state, asked, values, readCoins, server, later: (by: number) => { ms += by; } };
}
const names = ({ items }: AppTrending) => items.map((item) => (item.kind === "coin" ? (item["symbol"] as string) : item.symbol));
const fails = (code: string) => (error: unknown) => error instanceof SocialRouteError && error.code === code;

test("what enough people traded comes first, and then a perp and a coin take turns", async () => {
  const { state, server, asked } = world();
  state.coins = [coin(1, 4, "9000.5"), coin(2, 7, "10"), coin(3, 7, "20"), coin(4, 30, null), coin(5, 1, "1"), coin(6, 0, null)];
  const page = await server()("?ungraduated=suipump,blast");
  assert.deepEqual(names(page), ["C4", "C3", "C2", "P902", "SUI", "P901", "BTC", "ETH", "WAL", "DEEP", "C1", "C5"]);
  assert.deepEqual([page.next_cursor, page.missing, page.missing_venues, page.made_ms], [null, [], [], NOW]);
  assert.equal(asked[0], "/v1/pads/coins?sort=volume&ungraduated=blast%2Csuipump&limit=100&offset=0");
  assert.deepEqual(page.items.slice(0, 5).map(({ people_24h: people }) => people), [30, 7, 7, null, null]);
  const [other, first] = [page.items.find((item) => item.kind === "perp" && item.symbol === "P901"), page.items[3]!];
  assert.ok(first.kind === "perp" && other?.kind === "perp");
  assert.deepEqual([first.line!.from_ms, first.line!.step_ms, first.line!.prices_usd.length, first.line!.prices_usd[0], first.line!.prices_usd.at(-1)], [NOW + 2 * 900_000, 2_700_000, 32, null, "95"]);
  assert.deepEqual([other.line, other.change_24h_bps, other.max_leverage, other.refusal], [null, -88, 15, { code: "perps_off" }]);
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
  assert.deepEqual([seen.length, new Set(seen).size, seen[20]], [157, 157, "C21"]);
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
    return JSON.stringify({ coins: turned, next_offset: null });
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
  values.set(key, { value: value.replace('"SUI"', '"BTC"'), untilMs });
  await assert.rejects(server()(`?cursor=${next}`), fails("list_expired"));
  values.set(key, { value, untilMs: Infinity });
  later(15 * MINUTE);
  await assert.rejects(server()(`?cursor=${next}`), fails("list_expired"));
});

test("a part of the coins never looks like all of them", async () => {
  for (const fault of ["secondAway", "movesAway"] as const) {
    const { state, server } = world();
    state.coins = Array.from({ length: 150 }, (_, place) => coin(place + 1, 200 - place, "5"));
    state[fault] = true;
    const page = await server()();
    assert.deepEqual([page.missing, names(page)[0]], [["coins"], "P902"], fault);
  }
});

test("half a list says so, and the whole one of the minute before is better while its rows are there", async () => {
  const { state, server, later } = world();
  state.coins = Array.from({ length: 25 }, (_, place) => coin(place + 1, 90 - place, "5"));
  state.perpsAway = true;
  const half = await server()();
  assert.deepEqual([half.missing, half.missing_venues, names(half)[0]], [["perps"], ["aftermath", "parchment"], "C1"]);
  state.perpsAway = false;
  assert.equal((await server()()).cursor, half.cursor, "everybody has the same half for some seconds");
  later(21_000);
  const whole = await server()();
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
  assert.deepEqual([perpsOnly.missing, names(perpsOnly).slice(0, 3)], [["coins"], ["P902", "SUI", "P901"]], "not an empty page of coins that can't be read");
  later(3 * MINUTE);
  state.perpsAway = true;
  await assert.rejects(server()(), fails("service_unavailable"));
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

test("people who wait for a slow list fill only their own places", async () => {
  const { server } = world();
  const get = server(true, () => new Promise(() => undefined));
  const answers = Array.from({ length: 21 }, () => get());
  answers.slice(0, 20).forEach((answer) => { answer.catch(() => undefined); });
  await assert.rejects(answers[20]!, fails("service_unavailable"));
  await assert.rejects(answers[0]!, fails("service_unavailable"), "nobody waits longer than the API does");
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
