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
  const state = { coins: [] as Coin[], perps: [perp(901, "10.00"), perp(902, "5000.00")], coinsAway: false, perpsAway: false, storeAway: false, linesAway: false };
  const asked: string[] = [];
  const values = new Map<string, string>();
  const redis: RedisCommands = {
    async execute([command, key, value, nx]) {
      if (state.storeAway) throw new Error("away");
      if (command === "GET") return values.get(key!) ?? null;
      assert.deepEqual([command, nx], ["SET", "NX"]);
      if (values.has(key!)) return null;
      values.set(key!, value!);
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
    return JSON.stringify({ coins: state.coins.slice(from, from + 100), next_offset: from + 100 < state.coins.length ? from + 100 : null });
  };
  const list = async () => { if (state.perpsAway) throw new Error("away"); return { markets: state.perps, missing: [] }; };
  const perps: ReturnType<TrendingListsDependencies["perps"]> = {
    list, heldList: async () => (state.perpsAway ? null : list()),
    lines: async () => { if (state.linesAway) throw new Error("away"); return { from_ms: NOW, step_ms: 900_000, lines: [{ market_id: perpId(902), prices_usd: Array.from({ length: APP_PERP_LINE_POINTS }, (_, point) => (point < 3 ? null : String(point))) }] }; },
  };
  const server = (stored = true) => {
    const lists = createTrendingLists({ readCoins, perps: () => perps, store: stored ? { redis, namespace: "t" } : null, now: () => ms });
    const route = createTrendingRoute({ kit, lists: () => lists }) as unknown as (request: Request) => Promise<Response>;
    return async (query = ""): Promise<AppTrending> => appTrendingSchema.parse(await (await route(new Request(`https://blast.fun/api/social/app/trending${query}`))).json());
  };
  return { state, asked, server, later: (by: number) => { ms += by; } };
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

test("servers that make the same minute's order at once keep one", async () => {
  const { state, server } = world();
  state.coins = Array.from({ length: 30 }, (_, place) => coin(place + 1, 10, "5"));
  const [a, b] = await Promise.all([server()(), server()()]);
  assert.deepEqual([a.cursor, names(a)], [b.cursor, names(b)]);
});

test("half a list says so, and the whole one of the minute before is better", async () => {
  const { state, server, later } = world();
  state.coins = [coin(1, 9, "5")];
  state.perpsAway = true;
  const half = await server()();
  assert.deepEqual([half.missing, half.missing_venues, names(half)], [["perps"], ["aftermath", "parchment"], ["C1", "SUI", "BTC", "ETH", "WAL", "DEEP"]]);
  later(MINUTE);
  state.perpsAway = false;
  const whole = await server()();
  assert.deepEqual(whole.missing, []);
  later(MINUTE);
  state.coinsAway = true;
  const kept = await server()();
  assert.deepEqual([kept.made_ms, kept.missing, names(kept)], [whole.made_ms, ["coins"], names(whole).slice(1)], "its order, without the rows that can't be read");
  later(2 * MINUTE);
  state.perpsAway = true;
  await assert.rejects(server()(), fails("service_unavailable"));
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
  for (const bad of ["?cursor=1", "?cursor=29973584.9-0", "?ungraduated=", "?ungraduated=other", "?cursor=a&cursor=b"]) await assert.rejects(get(bad), fails("invalid_parameter"));
});
