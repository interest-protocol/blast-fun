import assert from "node:assert/strict";
import test from "node:test";

import type { RedisCommands } from "@blast/core/lib/redis.ts";
import { PAD_HOME_LIST_NAMES, PAD_HOME_READ_MS, PAD_HOME_SCOPES, padHomeListPath, padHomeSchema, type PadHome, type PadHomeScope } from "@blast/core/modules/launchpad-contract/pad-home.ts";
import { padCoinsPath } from "@blast/core/modules/launchpad-contract/pads.ts";

import { testClient } from "../../../../core/test/fixtures/lib/web-security/client-address.ts";
import { createPadHome, PAD_HOME_TICK_MS, type PadHomeRead } from "./pad-home.ts";
import { createMarketRoutes, PAD_HOME_CACHE_CONTROL } from "./routes.ts";

const NOW = 1_798_488_000_000;
const SECOND = 1_000;
const id = (place: number) => `0x${place.toString(16).padStart(64, "0")}`;
type ListName = "trending" | "new" | "bonding" | "graduated";
type Change = Readonly<{ checkpoint?: number; more?: boolean; cursor?: string; coin?: Readonly<Record<string, unknown>> }>;
const page = (places: readonly number[], status = "bonding", { checkpoint = 9, more = false, cursor, coin = {} }: Change = {}) => ({
  coins: places.map((place) => ({ launch_id: id(place), status, symbol: `C${place}`, ...coin })),
  next_offset: more ? 20 : null, next_cursor: cursor, pads_checkpoint: checkpoint, pads_timestamp_ms: NOW, provenance: { checkpoint: 10, timestamp_ms: NOW, network: "mainnet" },
});
type Answer = ReturnType<typeof page> | Error | string | (() => Promise<string>);

/** A few server processes with one Redis, one blast-infra and one clock. */
function fleet(change: Partial<Record<ListName, Answer>> = {}) {
  let ms = NOW;
  let down = false;
  const values = new Map<string, { value: string; untilMs: number }>();
  const answers: Record<ListName, Answer> = { trending: page([1, 2]), new: page([1, 2], "bonding", { more: true }), bonding: page([2, 1]), graduated: page([3], "graduated"), ...change };
  const asked: string[] = [];
  const readTimes = new Map<string, number[]>();
  let [running, most] = [0, 0];
  const read: PadHomeRead = async (path) => {
    asked.push(path);
    const times = readTimes.get(path) ?? [];
    times.push(ms);
    readTimes.set(path, times);
    running += 1;
    most = Math.max(most, running);
    await new Promise((resolve) => setImmediate(resolve));
    running -= 1;
    const query = new URL(path, "https://infra.test").searchParams;
    const answer = answers[(query.get("status") ?? (query.get("sort") === "volume" ? "trending" : "new")) as ListName];
    if (answer instanceof Error) throw answer;
    if (typeof answer === "function") return answer();
    if (typeof answer === "string") return answer;
    return JSON.stringify({ ...answer, coins: answer.coins.map((coin) => ({ pad: query.get("pad") ?? "suipump", ...coin })) });
  };
  const get = (key: string) => { const found = values.get(key); return found && found.untilMs > ms ? found.value : null; };
  const schedule = (rest: string[]) => {
    const size = Number(rest[1]);
    const [pace, active, , ...turns] = rest.slice(2, 2 + size);
    const [spacing, owner, ...intervals] = rest.slice(2 + size);
    if (get(pace!) !== null) return [];
    const winner = turns.findIndex((key, i) => get(key) === null && (Number(intervals[i]) !== PAD_HOME_READ_MS || !get(active!)));
    if (winner !== -1) {
      const every = Number(intervals[winner]);
      const lease = { value: owner!, untilMs: ms + Math.max(every, 7_500) };
      if (every === PAD_HOME_READ_MS) values.set(active!, lease);
      values.set(turns[winner]!, lease);
      values.set(pace!, { value: "1", untilMs: ms + Number(spacing) });
    }
    return [winner + 1, ...turns.map(key => get(key) === null ? -2 : values.get(key)!.untilMs - ms - (get(key) === get(active!) ? 2_500 : 0))];
  };
  const finish = (rest: string[]) => {
    const [, , active, key, owner] = rest;
    if (get(active!) !== owner) return 0;
    values.delete(active!);
    if (get(key!) === owner) values.set(key!, { value: owner!, untilMs: values.get(key!)!.untilMs - 2_500 });
    return 1;
  };
  const commands: string[] = [];
  const redis: RedisCommands = {
    async execute([command, ...rest]) {
      commands.push(command!);
      if (down) throw new Error("away");
      if (command === "MGET") return rest.map(get);
      if (command === "EVALSHA" && rest[2]?.endsWith(":pace")) {
        return schedule(rest);
      }
      if (command === "EVALSHA" && rest[2]?.endsWith(":global")) {
        return finish(rest);
      }
      if (command === "EVALSHA") {
        // The same as the script does: `pad-home.integration.test.ts` runs that one.
        const [, , key, mine, value, px, apart] = rest as [string, string, string, string, string, string, string];
        const there = Number(get(key)?.split(":")[0] ?? Number.NaN);
        if (there >= Number(mine) && there <= Number(mine) + Number(apart)) return 0;
        values.set(key, { value, untilMs: ms + Number(px) });
        return 1;
      }
      assert.equal(command, "SET");
      const [key, value, ...options] = rest as [string, string, ...string[]];
      if (options[0] === "NX" && get(key) !== null) return null;
      assert.equal(options.at(-2), "PX");
      values.set(key, { value, untilMs: ms + Number(options.at(-1)) });
      return "OK";
    },
  };
  /** `ahead`: how far this one's clock is off. */
  const server = ({ stored = true, ahead = 0, waits = { first: 1_000, old: 100 } } = {}) => {
    const home = createPadHome({ store: stored ? { redis, namespace: "t", signingKey: "synthetic-key" } : null, read, now: () => ms + ahead, waits });
    return { ...home, get: async (scope: PadHomeScope = "all"): Promise<PadHome> => padHomeSchema.parse(JSON.parse((await home.read(scope)) ?? "null")) };
  };
  return { server, asked, readTimes, commands, answers, values, most: () => most, later: (by: number) => { ms += by; }, breaks: (now = true) => { down = now; } };
}
/** Lets the reads that nobody waits for end. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 60));

test("four lists are one answer: each coin once, every list in its order, and the query of its next page", async () => {
  const line = [null, "0.000368446717728300950199", "12.3456789", "0", "250", "0.1234501"];
  const cursor = `0-950000000000000000-${NOW}-${id(1)}`;
  const { server, asked } = fleet({ trending: page([3, 1], "bonding", { coin: { price_usd_line: line } }), bonding: page([2, 1], "bonding", { more: true, cursor }), graduated: page([4], "graduated") });
  const home = await server().get("suipump");
  assert.deepEqual(asked.toSorted(), [
    "/v1/pads/coins?pad=suipump&sort=new&limit=20&line=1", "/v1/pads/coins?pad=suipump&sort=volume&limit=20&line=1",
    "/v1/pads/coins?pad=suipump&status=bonding&sort=graduation&limit=20&line=1", "/v1/pads/coins?pad=suipump&status=graduated&sort=new&limit=20&line=1",
  ]);
  assert.deepEqual([home.pad, home.coins.map(({ launch_id }) => launch_id).toSorted()], ["suipump", [id(1), id(2), id(3), id(4)]]);
  assert.deepEqual([home.lists.trending!.launch_ids, home.lists.trending!.next, home.lists.trending!.read_ms], [[id(3), id(1)], null, NOW]);
  assert.equal(padCoinsPath(new Map(new URLSearchParams(home.lists.new!.next!))), "/v1/pads/coins?pad=suipump&sort=new&limit=20&offset=20&line=1");
  assert.equal(padCoinsPath(new Map(new URLSearchParams(home.lists.bonding!.next!))), `/v1/pads/coins?pad=suipump&status=bonding&sort=graduation&limit=20&cursor=${cursor}&line=1`, "a list with a cursor goes on from it");
  const coin = home.coins.find(({ launch_id }) => launch_id === id(3))!;
  assert.equal(coin["symbol"], "C3", "a coin goes to the app whole");
  assert.deepEqual(coin.price_usd_line, [null, "0.000368446", "12.345678", "0", "250", "0.12345"]);
});

test("a list goes on only from a place that its next page takes", async () => {
  const cursor = `0-5-${NOW}-${id(1)}`;
  const { server } = fleet({ new: page([1], "bonding", { more: true, cursor }), bonding: page([2], "bonding", { more: true, cursor: "5" }) });
  const { lists } = await server().get("suipump");
  assert.equal(padCoinsPath(new Map(new URLSearchParams(lists.new!.next!))), "/v1/pads/coins?pad=suipump&sort=new&limit=20&offset=20&line=1");
  assert.equal(lists.bonding, null, "a list with a place that nobody can use isn't kept");
});

test("the processes share one read of each list, however many people ask, and any of them has the answer", async () => {
  const { server, asked, later, most, readTimes } = fleet();
  const servers = Array.from({ length: 4 }, () => server({ waits: { first: 2_000, old: 1_000 } }));
  await Promise.all(servers.flatMap((each) => [each.get(), each.get()]));
  assert.equal(asked.length, 4);
  for (let ms = 0; ms < 30 * SECOND; ms += PAD_HOME_TICK_MS) {
    later(PAD_HOME_TICK_MS);
    await Promise.all(servers.map(each => each.keepReady()));
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  await settle();
  const starts = [...readTimes.values()].flat().filter(ms => ms > NOW).sort((a, b) => a - b);
  assert.ok(starts.slice(1).every((ms, index) => ms - starts[index]! >= 400));
  const count = (scope: PadHomeScope) => asked.filter((path) => (new URL(path, "https://infra.test").searchParams.get("pad") ?? "all") === scope).length;
  assert.deepEqual(PAD_HOME_SCOPES.map(count).map((reads, place) => (place === 0 ? reads >= 20 && reads <= 28 : reads === 8)), [true, true, true, true, true], "every 5 and every 15 seconds");
  assert.ok(most() <= 8, "two at a time for each process");
  const before = asked.length;
  const [fresh] = await Promise.all([server().get("popular"), servers[0]!.get("popular")]);
  assert.equal(asked.length, before, "a new process finds it ready");
  assert.ok(NOW + 30 * SECOND - fresh.lists.new!.read_ms <= 16 * SECOND);
});

test("a list that fails keeps its last page with its time, and goes away after ten minutes however often others are read", async () => {
  const { server, answers, later, readTimes } = fleet();
  const [first, other] = [server(), server()];
  await first.get();
  answers.graduated = new Error("away");
  let last = 0;
  for (let passed = 0; passed < 600; passed += 10) {
    later(10 * SECOND);
    await first.keepReady();
    await settle();
    const home = await other.get();
    if (home.lists.graduated) { last = passed + 10; assert.equal(home.lists.graduated.read_ms, NOW); }
    else assert.ok(home.coins.every(({ launch_id }) => launch_id !== id(3)), "its coin goes with it");
  }
  assert.ok(last >= 540 && last < 565, `it was there for ${last} seconds`);
  for (const scope of PAD_HOME_SCOPES) {
    const interval = scope === "all" ? PAD_HOME_READ_MS : 3 * PAD_HOME_READ_MS;
    for (const name of PAD_HOME_LIST_NAMES) {
      const path = padHomeListPath(scope, name);
      const times = readTimes.get(path) ?? [];
      assert.ok(times.length >= 2, `${path} was retried`);
      for (let i = 1; i < times.length; i += 1) {
        assert.ok(times[i]! - times[i - 1]! >= interval, `${path} retried before ${interval}ms`);
      }
    }
  }
});

test("when nothing can be read any more, the last answer is given until it is too old, and then none", async () => {
  const { server, answers, later } = fleet();
  const [first, other] = [server(), server()];
  await first.get();
  for (const name of ["trending", "new", "bonding", "graduated"] as const) answers[name] = new Error("away");
  later(500 * SECOND);
  assert.equal((await other.get()).lists.new!.read_ms, NOW);
  later(90 * SECOND);
  assert.deepEqual([await other.read("all"), await first.read("all")], [null, null]);
});

test("without Redis a process reads for itself, less often, and keeps what it has", async () => {
  const { server, asked, answers, later, breaks } = fleet();
  const home = server();
  await home.get();
  breaks();
  later(6 * SECOND);
  answers.graduated = new Error("away");
  assert.equal((await home.get()).lists.graduated!.read_ms, NOW, "a list that fails doesn't take the last one away");
  await settle();
  assert.equal(asked.length, 8);
  for (let second = 0; second < 12; second += 1) { later(SECOND); await home.get(); await settle(); }
  assert.equal(asked.length, 8);
  const alone = fleet();
  assert.equal((await alone.server({ stored: false }).get()).coins.length, 3, "a development server has none");
});

test("nobody waits for a slow list when there is another one, and only the first wait for one that isn't there", async () => {
  const never = () => new Promise<string>(() => undefined);
  const { server, later, answers } = fleet({ graduated: never });
  const home = server({ waits: { first: 2_000, old: 1_000 } });
  let began = performance.now();
  const first = await home.get();
  assert.ok(performance.now() - began < 2_300, "the API gives up after four seconds");
  assert.deepEqual([first.lists.graduated, first.lists.new!.launch_ids.length], [null, 2]);
  answers.new = never;
  later(10 * SECOND);
  began = performance.now();
  assert.equal((await home.get()).lists.new!.read_ms, NOW);
  assert.ok(performance.now() - began < 500);
});

test("a coin is shown as the furthest checkpoint knew it, and one that graduated leaves the bonding list", async () => {
  const { server } = fleet({
    trending: page([1], "bonding", { checkpoint: 3, coin: { symbol: "NEW" } }), new: page([1], "bonding", { checkpoint: 2, coin: { symbol: "OLD" } }),
    bonding: page([1, 5], "bonding", { checkpoint: 3, coin: { symbol: "NEW" } }), graduated: page([5], "graduated", { checkpoint: 4 }),
  });
  const home = await server().get();
  assert.equal(home.coins.find(({ launch_id }) => launch_id === id(1))!["symbol"], "NEW");
  assert.deepEqual([home.lists.bonding!.launch_ids, home.lists.graduated!.launch_ids], [[id(1)], [id(5)]]);
  assert.equal(home.coins.find(({ launch_id }) => launch_id === id(5))!.status, "graduated");
});

test("a stored page that isn't ours, and an answer of another shape, are as if they weren't there", async () => {
  const { server, values, answers, later } = fleet();
  await server().get();
  for (const [key, entry] of values) if (key.endsWith(":page")) values.set(key, { ...entry, value: key.includes("new") ? "17:{bad" : entry.value.replace(/^(\d+):/, (_all, time: string) => `${Number(time) + 1}:`) });
  answers.graduated = JSON.stringify({ coins: [{ launch_id: id(3) }] });
  answers.trending = page([1], "bonding", { coin: { price_usd_line: ["1e-8"] } });
  later(6 * SECOND);
  const home = await server().get();
  assert.deepEqual([home.lists.trending, home.lists.graduated, home.lists.new!.read_ms], [null, null, NOW + 6 * SECOND]);
});

test("the route gives the answer as it is, and refuses a launchpad it doesn't know", async () => {
  const asked: PadHomeScope[] = [];
  const routes = createMarketRoutes({ limiter: null, upstream: () => assert.fail("no read of blast-infra"), padHome: async (scope) => { asked.push(scope); if (scope === "popular") return null; return `{"for":"${scope}"}`; } });
  const get = (query: string) => routes.handle(new Request(`https://blast.test/api/launchpad/market/pads/home${query}`), testClient());
  const all = await get("");
  assert.deepEqual([all.status, all.headers.get("Cache-Control"), await all.json()], [200, PAD_HOME_CACHE_CONTROL, { for: "all" }]);
  assert.deepEqual(await (await get("?pad=blast")).json(), { for: "blast" });
  assert.deepEqual([(await get("?pad=other")).status, (await get("?limit=5")).status, (await get("?pad=popular")).status], [400, 400, 503]);
  assert.deepEqual(asked, ["all", "blast", "popular"]);
});

test("the list paths take held coins, and never both ways of naming them", () => {
  const sui = `${id(2)}::sui::SUI`;
  assert.equal(padCoinsPath(new Map([["coin_types", `${sui},${sui}`]])), `/v1/pads/coins?coin_types=${encodeURIComponent(`${sui},${sui}`)}`);
  const long = `${id(2)}::${"m".repeat(128)}::${"N".repeat(128)}`;
  for (const bad of ["", ",", `${sui},`, "SUI", `${sui}<,>`, `${sui}<u8>>`, Array.from({ length: 51 }, () => sui).join(","), Array.from({ length: 50 }, () => long).join(",")]) assert.throws(() => padCoinsPath(new Map([["coin_types", bad]])));
  assert.throws(() => padCoinsPath(new Map([["coin_type", sui], ["coin_types", sui]])));
  assert.equal(padHomeListPath("all", "bonding"), "/v1/pads/coins?status=bonding&sort=graduation&limit=20&line=1");
  const cursor = `0--${NOW}-${id(1)}`;
  assert.equal(padCoinsPath(new Map([["cursor", cursor], ["sort", "graduation"]])), `/v1/pads/coins?sort=graduation&cursor=${cursor}`);
  for (const bad of [{ cursor }, { cursor, sort: "volume" }, { cursor, sort: "graduation", offset: "20" }, { cursor: "0-1-2", sort: "graduation" }]) assert.throws(() => padCoinsPath(new Map(Object.entries(bad))));
});

test("a slow read never takes the place of one that began after it", async () => {
  const { server, answers, values, later, breaks } = fleet();
  const [slow, fast] = [server(), server()];
  let end: () => void = () => undefined;
  const wait = new Promise<void>((resolve) => { end = resolve; });
  answers.new = async () => { await wait; return JSON.stringify(page([7])); };
  // Redis is still connecting, so nobody has the turn.
  breaks();
  const first = slow.get();
  await settle();
  breaks(false);
  answers.new = page([8]);
  later(SECOND);
  await fast.get();
  end();
  await Promise.all([first, settle()]);
  assert.deepEqual((await server().get()).lists.new!.launch_ids, [id(8)]);
  later(6 * SECOND);
  answers.new = new Error("away");
  assert.deepEqual((await slow.get()).lists.new!.launch_ids, [id(8)], "the slow one shows it too");
  assert.ok([...values].some(([key, { value }]) => key.endsWith("all:new:page") && value.startsWith(`${NOW + SECOND}:`)));
});

test("a page from a clock that is far ahead isn't taken, and doesn't keep the next one out", async () => {
  const { server, later } = fleet();
  await server({ ahead: 90 * SECOND }).get();
  later(6 * SECOND);
  const home = await server().get();
  assert.equal(home.lists.new!.read_ms, NOW + 6 * SECOND);
  assert.equal((await server().get()).lists.new!.read_ms, NOW + 6 * SECOND);
});

test("while nothing can be read, Redis is asked no more often than once a second", async () => {
  const away = new Error("away");
  const { server, commands, later } = fleet({ trending: away, new: away, bonding: away, graduated: away });
  const home = server();
  assert.equal(await home.read("all"), null);
  later(SECOND);
  await home.read("all");
  await settle();
  const before = commands.length;
  for (let time = 0; time < 100; time += 1) assert.equal(await home.read("all"), null);
  assert.equal(commands.length, before);
});

test("every launchpad gets its turns when reads are slow, and nothing is read after the end", async () => {
  const { server, asked, later } = fleet({ trending: () => settle().then(() => JSON.stringify(page([1]))) });
  const home = server();
  for (let second = 0; second < 120; second += 1) {
    later(SECOND);
    void home.keepReady();
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  for (const scope of PAD_HOME_SCOPES) assert.ok(asked.filter((path) => (new URL(path, "https://infra.test").searchParams.get("pad") ?? "all") === scope).length >= 4, scope);
  home.stop();
  await settle();
  const before = asked.length;
  later(60 * SECOND);
  await home.keepReady();
  await settle();
  assert.equal(asked.length, before);
});

test("after a time without anybody the first one gets new lists when they come soon", async () => {
  const { server, later } = fleet();
  await server().get();
  later(500 * SECOND);
  assert.equal((await server().get()).lists.new!.read_ms, NOW + 500 * SECOND);
});

test("a page that can't be kept leaves the last one where it is", async () => {
  const { server, answers, later } = fleet();
  const home = server();
  await home.get("suipump");
  answers.new = page([4], "bonding", { coin: { pad: "popular" } });
  answers.trending = JSON.stringify(page([4])).replace('"symbol":"C4"', `"symbol":${"[".repeat(20_000)}${"]".repeat(20_000)}`);
  later(16 * SECOND);
  await home.get("suipump");
  await settle();
  later(6 * SECOND);
  const { lists } = await home.get("suipump");
  assert.deepEqual([lists.new!.read_ms, lists.trending!.read_ms, lists.bonding!.read_ms], [NOW, NOW, NOW + 16 * SECOND]);
});

test("Trending shares only the five signed volume pages without asking for another market read", async () => {
  const { server, asked, commands, later } = fleet({ trending: page([4], "bonding", { coin: { price_usd_line: ["1.234567890", null] } }) });
  await server().read("all");
  await settle();
  const before = asked.length;
  const follower = server();
  commands.length = 0;
  const [lines] = await Promise.all([follower.trendingCoins(), follower.trendingCoins()]);
  assert.deepEqual([...lines.keys()], [id(4)]);
  assert.deepEqual(lines.get(id(4))?.coin.price_usd_line, ["1.234567", null]);
  assert.equal(lines.get(id(4))?.readMs, NOW);
  assert.deepEqual(commands, ["MGET"]);
  later(PAD_HOME_READ_MS);
  assert.equal((await follower.trendingCoins()).get(id(4))?.readMs, NOW);
  assert.deepEqual(commands, ["MGET", "MGET"]);
  assert.equal(asked.length, before);
});

test("a fast cold page on this server can still start while scheduled reads hang", async () => {
  const never = () => new Promise<string>(() => undefined);
  const { server, answers, later, most } = fleet({ trending: never, new: never });
  const home = server({ waits: { first: 500, old: 100 } });
  await home.keepReady();
  later(500);
  await home.keepReady();
  await settle();
  answers.trending = page([1]);
  answers.new = page([2]);
  const shown = await home.get("popular");
  assert.ok(shown.lists.trending);
  assert.ok(shown.lists.new);
  assert.ok(most() <= 2);
  home.stop();
});

test("a warm global request leaves due lists to the active publisher but still refreshes when it stops", async () => {
  const { server, asked, later, answers } = fleet();
  await server().get();
  const home = server();
  later(6 * SECOND);
  answers.trending = () => new Promise<string>(() => undefined);
  await home.keepReady();
  assert.equal((await home.get()).lists.new!.read_ms, NOW);
  await settle();
  assert.equal(asked.length, 5, "a foreground hit must not launch other global refreshes alongside the slow one");
  answers.trending = page([1]);
  later(6 * SECOND);
  await home.get();
  await settle();
  assert.ok(asked.includes(padHomeListPath("all", "new"), 5), "without a recent tick, on-demand refresh still works");
  home.stop();
});
