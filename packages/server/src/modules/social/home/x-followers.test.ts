import assert from "node:assert/strict";
import test from "node:test";

import { createSocialDataClient, DISPLAY_WAIT_MS, RESERVE_LOOKUPS } from "@blast/server/modules/social/social-data/client.ts";
import { memorySocialDataStore, type SocialDataStore } from "@blast/server/modules/social/social-data/store.ts";
import { socialDataFixture } from "../../../../test/fixtures/social-data.ts";
import {
  createXFollowerCache, type XFollowerCache, X_FOLLOWERS_FRESH_MS, X_FOLLOWERS_MAX_ENTRIES, X_FOLLOWERS_MAX_QUEUED, X_FOLLOWERS_MISSING_MS, X_FOLLOWERS_RECHECK_MS, X_USERS_PER_REQUEST,
} from "./x-followers.ts";

const profilesOf = (count: number) => Object.fromEntries(Array.from({ length: count }, (_, index) => [String(index + 1), { handle: `user_${index + 1}`, followers: (index + 1) * 10 }]));

/** `count` backend processes over one shared store and one SocialData account. */
function fleet(input: Readonly<{ provider: ReturnType<typeof socialDataFixture>; count?: number; dailyLookups?: number; warmLookups?: number; store?: SocialDataStore }>) {
  const clock = { ms: Date.UTC(2026, 11, 27, 12) };
  const now = () => clock.ms;
  const store = input.store ?? memorySocialDataStore(now);
  input.provider.state.now = now;
  const start = () => createXFollowerCache({
    client: createSocialDataClient({ token: "fixture-key", store, fetch: input.provider.fetch, now }), dailyLookups: input.dailyLookups ?? 5_000, warmLookups: input.warmLookups, now,
  });
  return { clock, store, start, workers: Array.from({ length: input.count ?? 1 }, start) as [XFollowerCache, ...XFollowerCache[]] };
}

/** Every process reads `ids`, as each does when it builds Home, and its refresh settles. */
async function readAll(workers: readonly XFollowerCache[], ids: readonly string[]) {
  const answers = workers.map((worker) => worker.read(ids));
  await Promise.all(workers.map((worker) => worker.settled()));
  return answers;
}

test("four processes that want the same accounts at once cost one request", async () => {
  const provider = socialDataFixture({ profiles: profilesOf(60) });
  const { clock, start, workers } = fleet({ provider, count: 4 });
  const ids = Object.keys(profilesOf(60));
  const gate = Promise.withResolvers<void>();
  provider.state.gate = gate.promise;
  const first = workers.map((worker) => worker.read([...ids, ...ids, "not-an-id"]));
  assert.ok(first.every((answer) => answer.size === 0), "readers never wait");
  gate.resolve();
  await Promise.all(workers.map((worker) => worker.settled()));
  assert.equal(provider.count("ids"), 1);
  assert.deepEqual(provider.askedIds(), ids, "each account once");

  // The processes that lost the turn find the profiles in the shared store, as does one started later.
  clock.ms += X_FOLLOWERS_RECHECK_MS;
  const later = start();
  await readAll([...workers, later], ids);
  for (const worker of [...workers, later]) {
    assert.equal(worker.read(ids).size, 60);
    assert.equal(worker.handles(["7"]).get("7"), "user_7");
  }
  assert.equal(provider.count("ids"), 1);

  // Six hours on, the old counts still show while one process replaces them for all.
  provider.state.profiles.set("7", { handle: "renamed", followers: 9 });
  clock.ms += X_FOLLOWERS_FRESH_MS;
  assert.ok((await readAll(workers, ids)).every((answer) => answer.get("7") === 70));
  clock.ms += X_FOLLOWERS_RECHECK_MS;
  await readAll(workers, ids);
  assert.ok(workers.every((worker) => worker.read(["7"]).get("7") === 9 && worker.handles(["7"]).get("7") === "renamed"));
  assert.equal(provider.count("ids"), 2);
});

test("an account SocialData leaves out is asked for again after an hour; a failure is not taken for one", async () => {
  const provider = socialDataFixture({ profiles: profilesOf(2) });
  const { clock, workers } = fleet({ provider, count: 2 });
  await readAll(workers, ["1", "999"]);
  clock.ms += X_FOLLOWERS_RECHECK_MS;
  await readAll(workers, ["1", "999"]);
  assert.deepEqual(provider.askedIds(), ["1", "999"]);
  clock.ms += X_FOLLOWERS_MISSING_MS;
  await readAll(workers, ["1", "999"]);
  assert.deepEqual(provider.askedIds(), ["1", "999", "999"]);
  // No user at all is a 404 or an empty list; both are answers.
  assert.equal(workers[0].read(["999"]).size, 0);

  for (const failure of ["timeout", "malformed", { status: 404 }, { status: 500 }, { status: 429, headers: { "retry-after": "60" } }] as const) {
    const flaky = socialDataFixture({ profiles: profilesOf(2) });
    const one = fleet({ provider: flaky });
    flaky.state.failures.push(failure);
    await readAll(one.workers, ["2"]);
    one.clock.ms += X_FOLLOWERS_RECHECK_MS;
    await readAll(one.workers, ["2"]);
    assert.equal(flaky.count("ids"), 1, "the fleet waits after a failure");
    one.clock.ms += DISPLAY_WAIT_MS;
    await readAll(one.workers, ["2"]);
    assert.equal(one.workers[0].read(["2"]).get("2"), 20, "and asks again after the wait, not an hour later");
  }
});

test("without credits Home keeps its old counts, the fleet stops asking, and a top-up is noticed", async () => {
  const provider = socialDataFixture({ profiles: profilesOf(30) });
  const { clock, store, workers } = fleet({ provider, count: 4 });
  const ids = Object.keys(profilesOf(30));
  await readAll(workers, ids);
  clock.ms += X_FOLLOWERS_RECHECK_MS;
  await readAll(workers, ids);
  provider.state.balanceUsd = 0;
  clock.ms += X_FOLLOWERS_FRESH_MS;
  // A day of Home builds, one a minute in every process.
  for (let minute = 0; minute < 24 * 60; minute += 1) {
    for (const answer of await readAll(workers, ids)) assert.equal(answer.size, 30);
    clock.ms += 60_000;
  }
  assert.equal(provider.count("ids"), 1, "not one paid call in a day without credits");
  assert.ok(provider.count("balance") <= 1 + 24 * 4 + 4, `${provider.count("balance")} free balance reads`);
  provider.state.balanceUsd = 5;
  provider.state.profiles.set("1", { handle: "user_1", followers: 11 });
  for (let minute = 0; minute < 32; minute += 1) {
    await readAll(workers, ids);
    clock.ms += 60_000;
  }
  assert.ok(workers.every((worker) => worker.read(["1"]).get("1") === 11));
  assert.equal(provider.count("ids"), 2);

  // After another long outage, a fee assignment's answer is enough: Home does not sit out its own wait.
  provider.state.balanceUsd = 0;
  clock.ms += X_FOLLOWERS_FRESH_MS;
  // Ten minutes are left of a fifteen-minute wait.
  for (let minute = 0; minute < 50; minute += 1) {
    await readAll(workers, ids);
    clock.ms += 60_000;
  }
  provider.state.balanceUsd = 5;
  provider.state.profiles.set("1", { handle: "user_1", followers: 12 });
  await readAll(workers, ids);
  assert.equal(provider.count("ids"), 2, "Home still waits");
  clock.ms += X_FOLLOWERS_RECHECK_MS;
  const assignment = createSocialDataClient({ token: "fixture-key", store, fetch: provider.fetch, now: () => clock.ms });
  assert.equal((await assignment.userByHandle("user_2")).kind, "ok");
  for (let read = 0; read < 2; read += 1) {
    await readAll(workers, ids);
    clock.ms += X_FOLLOWERS_RECHECK_MS;
  }
  assert.ok(workers.every((worker) => worker.read(["1"]).get("1") === 12));
});

test("a batch asks only for what no process has, also when others took its later ids", async () => {
  const provider = socialDataFixture({ profiles: profilesOf(150) });
  const ids = Object.keys(profilesOf(150));
  const shared = memorySocialDataStore();
  let turns = 0;
  const store: SocialDataStore = { ...shared, async lease(key, ttlMs) {
    // Before this process's first turn, another one stored ids 1-50 and 101-150.
    if (key === "refresh" && (turns += 1) === 1) {
      const entry = JSON.stringify({ followers: 1, handle: null, missing: false, readMs: Date.UTC(2026, 11, 27, 12), freshMs: X_FOLLOWERS_FRESH_MS });
      await shared.set([...ids.slice(0, 50), ...ids.slice(100)].map((id) => [`profile:${id}`, entry] as const), 60_000);
    }
    return shared.lease(key, ttlMs);
  } };
  const { workers } = fleet({ provider, store });
  await readAll(workers, ids);
  assert.deepEqual(provider.askedIds(), ids.slice(50, 100));
  assert.equal(workers[0].read(ids).size, 150);
});

test("a 404 for several accounts, or an answer about others, keeps what was known of them", async () => {
  for (const failure of [{ status: 404 }, "malformed", "strangers"] as const) {
    const provider = socialDataFixture({ profiles: profilesOf(3) });
    const { clock, workers } = fleet({ provider });
    await readAll(workers, ["1", "2"]);
    clock.ms += X_FOLLOWERS_FRESH_MS;
    provider.state.failures.push(failure);
    await readAll(workers, ["1", "2"]);
    assert.deepEqual([...workers[0].read(["1", "2"])], [["1", 10], ["2", 20]], JSON.stringify(failure));
    assert.equal(workers[0].handles(["1"]).get("1"), "user_1");
    clock.ms += X_FOLLOWERS_MISSING_MS;
    provider.state.profiles.set("1", { handle: "user_1", followers: 11 });
    await readAll(workers, ["1", "2"]);
    assert.equal(workers[0].read(["1"]).get("1"), 11);
  }
});

test("a 404 for a whole batch hides no account that exists: the fleet finds the missing one by halves", async () => {
  const provider = socialDataFixture({ profiles: profilesOf(99) });
  provider.state.strictBatches = true;
  const { clock, workers } = fleet({ provider, count: 4 });
  const ids = ["999", ...Object.keys(profilesOf(99))];
  let minutes = 0;
  // After each request it is another process's turn.
  for (let size = 0; minutes < 180 && size < 99; minutes += 1) {
    const worker = workers[provider.count("ids") % 4]!;
    await readAll([worker], ids);
    size = worker.read(ids).size;
    clock.ms += 60_000;
  }
  assert.ok(minutes <= 70, `${minutes} minutes`);
  assert.deepEqual(provider.calls.filter((call) => call.endpoint === "ids").slice(0, 8).map((call) => call.asked.length), [100, 50, 25, 13, 7, 4, 2, 1]);
  assert.ok(provider.count("ids") <= 20, `${provider.count("ids")} requests`);
  const before = provider.count("ids");
  await readAll(workers, ids);
  assert.equal(provider.count("ids"), before, "the one that is missing waits its hour");
});

test("a profile without a handle or a count keeps what was known, and the rest of its batch counts", async () => {
  const provider = socialDataFixture({ profiles: profilesOf(5) });
  const { clock, workers: [cache] } = fleet({ provider });
  await readAll([cache], ["1", "2", "3", "4", "5"]);
  clock.ms += X_FOLLOWERS_FRESH_MS;
  const ids = ["1", "2", "3", "4", "5"];
  provider.state.profiles.set("1", { handle: "", followers: -1 });
  provider.state.profiles.set("2", {});
  provider.state.profiles.set("3", { followers: 33 });
  provider.state.profiles.set("4", { handle: "renamed" });
  provider.state.profiles.set("5", { handle: "user_5", followers: 55 });
  await readAll([cache], ids);
  assert.deepEqual([...cache.read(ids)], [["1", 10], ["2", 20], ["3", 33], ["4", 40], ["5", 55]]);
  assert.deepEqual([...cache.handles(ids)], [["1", "user_1"], ["2", "user_2"], ["3", "user_3"], ["4", "renamed"], ["5", "user_5"]]);
  clock.ms += X_FOLLOWERS_MISSING_MS;
  await readAll([cache], ids);
  assert.deepEqual(provider.calls.at(-1)?.asked, ["1", "2", "3", "4"], "only the incomplete ones are asked for again");
});

test("another process's incomplete profile does not erase what this one knows, a missing one does", async () => {
  const provider = socialDataFixture({ profiles: profilesOf(2) });
  const { clock, store, start } = fleet({ provider });
  const [one, other] = [start(), start()];
  await readAll([one], ["1", "2"]);
  clock.ms += X_FOLLOWERS_FRESH_MS;
  await store.remove(["profile:1", "profile:2"]);
  provider.state.profiles.set("1", { followers: 11 });
  provider.state.profiles.delete("2");
  await readAll([other], ["1", "2"]);
  await readAll([one], ["1", "2"]);
  assert.deepEqual([...one.read(["1", "2"])], [["1", 11]]);
  assert.deepEqual([...one.handles(["1", "2"])], [["1", "user_1"]]);
  assert.equal(provider.count("ids"), 2, "one request each time");
});

test("a handle SocialData left out is not passed on to other processes", async () => {
  const provider = socialDataFixture({ profiles: profilesOf(1) });
  const { clock, start, workers: [cache] } = fleet({ provider });
  await readAll([cache], ["1"]);
  clock.ms += X_FOLLOWERS_FRESH_MS;
  provider.state.profiles.set("1", { followers: 11 });
  await readAll([cache], ["1"]);
  assert.equal(cache.handles(["1"]).get("1"), "user_1", "the process that knew it still shows it");
  const later = start();
  await readAll([later], ["1"]);
  assert.equal(later.read(["1"]).get("1"), 11);
  assert.equal(later.handles(["1"]).size, 0);
  assert.equal(provider.count("ids"), 2);
});

test("the day's last lookups need only their own credits, and a blocked request gives them back", async () => {
  const provider = socialDataFixture({ profiles: profilesOf(100), balanceUsd: (RESERVE_LOOKUPS + 50) * 0.0002 });
  await readAll(fleet({ provider, dailyLookups: 1 }).workers, Object.keys(profilesOf(100)));
  assert.deepEqual(provider.askedIds(), ["1"]);

  const empty = socialDataFixture({ profiles: profilesOf(1), balanceUsd: 0 });
  const { clock, workers } = fleet({ provider: empty, dailyLookups: 1 });
  await readAll(workers, ["1"]);
  empty.state.balanceUsd = 5;
  clock.ms += DISPLAY_WAIT_MS;
  await readAll(workers, ["1"]);
  assert.deepEqual(empty.askedIds(), ["1"]);
});

test("a cap found spent just before midnight does not hold the new day", async () => {
  const provider = socialDataFixture({ profiles: profilesOf(2) });
  const clock = { ms: Date.UTC(2026, 11, 27, 23) };
  const now = () => clock.ms;
  provider.state.now = now;
  const memory = memorySocialDataStore(now);
  // Redis answers a second later.
  const store: SocialDataStore = { ...memory, async add(...args) { const total = await memory.add(...args); clock.ms += 1_000; return total; } };
  const cache = createXFollowerCache({ client: createSocialDataClient({ token: "fixture-key", store, fetch: provider.fetch, now }), dailyLookups: 1, now });
  await readAll([cache], ["1"]);
  clock.ms = Date.UTC(2026, 11, 28) - 500;
  await readAll([cache], ["2"]);
  assert.deepEqual(provider.askedIds(), ["1"]);
  clock.ms += X_FOLLOWERS_RECHECK_MS;
  await readAll([cache], ["2"]);
  assert.deepEqual(provider.askedIds(), ["1", "2"]);
});

test("losing the shared count does not let one process pass the day's cap", async () => {
  const provider = socialDataFixture({ profiles: profilesOf(9) });
  const shared = memorySocialDataStore();
  const { workers } = fleet({ provider, dailyLookups: 3, store: shared });
  await readAll(workers, ["1", "2", "3"]);
  await shared.remove(["lookups:2026-12-27"]);
  await readAll(workers, ["4"]);
  assert.deepEqual(provider.askedIds(), ["1", "2", "3"]);
});

test("the day's cap is the fleet's, a refused call gives its count back, and a lost one keeps it", async () => {
  const provider = socialDataFixture({ profiles: profilesOf(9) });
  const { clock, workers } = fleet({ provider, count: 2, dailyLookups: 4 });
  const asked = async (worker: XFollowerCache, ids: readonly string[]) => {
    clock.ms += DISPLAY_WAIT_MS;
    await readAll([worker], ids);
    return provider.askedIds().length;
  };
  assert.equal(await asked(workers[0], ["1", "2"]), 2);
  provider.state.failures.push({ status: 500 });
  assert.equal(await asked(workers[1], ["3"]), 3);
  assert.equal(await asked(workers[1], ["3"]), 4);
  provider.state.failures.push("timeout");
  assert.equal(await asked(workers[0], ["4"]), 5);
  assert.equal(await asked(workers[1], ["5"]), 5, "the lost call spent the fourth lookup");
  clock.ms += 24 * 60 * 60 * 1000;
  await readAll([workers[1]], ["5"]);
  assert.equal(workers[1].read(["5"]).get("5"), 50, "a new UTC day starts a new count");
});

test("no one asks SocialData while the shared store is away, and Home still answers", async () => {
  const provider = socialDataFixture({ profiles: profilesOf(3) });
  const clock = { away: false };
  const memory = memorySocialDataStore();
  const guard = <Args extends unknown[], Result>(run: (...args: Args) => Promise<Result>) => async (...args: Args) => {
    if (clock.away) throw new Error("store away");
    return run(...args);
  };
  const store: SocialDataStore = { get: guard(memory.get), set: guard(memory.set), extend: guard(memory.extend), remove: guard(memory.remove), add: guard(memory.add), spend: guard(memory.spend), lease: guard(memory.lease) };
  const { workers } = fleet({ provider, count: 4, store });
  await readAll(workers.slice(0, 1), ["1"]);
  clock.away = true;
  assert.equal((await readAll(workers, ["1", "2"]))[0]!.get("1"), 10);
  assert.deepEqual(provider.askedIds(), ["1"]);
});

test("the queue, a request and the kept counts are bounded; without a key nothing is asked", async () => {
  const provider = socialDataFixture({ profiles: profilesOf(X_FOLLOWERS_MAX_ENTRIES + 500), balanceUsd: 100 });
  const { clock, workers: [cache], start } = fleet({ provider, dailyLookups: 100_000 });
  const many = [...provider.state.profiles.keys()];
  await readAll([cache], many.slice(0, X_FOLLOWERS_MAX_QUEUED + 5));
  assert.equal(provider.askedIds().length, X_FOLLOWERS_MAX_QUEUED, "ids past the queue limit wait for a later read");
  assert.ok(provider.calls.every((call) => call.asked.length <= X_USERS_PER_REQUEST));
  for (let from = X_FOLLOWERS_MAX_QUEUED; from < many.length; from += X_FOLLOWERS_MAX_QUEUED) {
    // The fleet's batches a minute are bounded too.
    clock.ms += 60_000;
    await readAll([cache], many.slice(from, from + X_FOLLOWERS_MAX_QUEUED));
  }
  assert.equal(cache.read(["1"]).size, 0, "the oldest count is dropped past the entry limit");
  await cache.settled();
  const calls = provider.calls.length;
  const other = start();
  await readAll([other], ["1"]);
  assert.equal(other.read(["1"]).get("1"), 10, "and comes back from the shared store");
  assert.equal(provider.calls.length, calls);
  assert.equal(createXFollowerCache({ client: null, dailyLookups: 10 }).read(["1"]).size, 0);
});

test("a handle Home could not show is dropped, its count is kept", async () => {
  const provider = socialDataFixture({ profiles: { "11": { handle: "frog_dad", followers: 48_000 }, "12": { handle: "not a handle!", followers: 3 } } });
  const { workers: [cache] } = fleet({ provider });
  cache.handles(["11", "12"]);
  await readAll([cache], ["11", "12"]);
  assert.deepEqual([...cache.handles(["11", "12"])], [["11", "frog_dad"]]);
  assert.deepEqual([...cache.read(["11", "12"])], [["11", 48_000], ["12", 3]]);
  assert.equal(provider.count("ids"), 1, "handles and counts share one request");
});

test("the cache logs its hits, misses and held-back requests together, without an account", async (t) => {
  const lines: Record<string, unknown>[] = [];
  const metrics = process.env.MISSION_CONTROL_METRICS;
  process.env.MISSION_CONTROL_METRICS = "on";
  t.after(() => { if (metrics === undefined) delete process.env.MISSION_CONTROL_METRICS; else process.env.MISSION_CONTROL_METRICS = metrics; });
  for (const level of ["info", "warn", "error"] as const) t.mock.method(console, level, (line: string) => { lines.push(JSON.parse(line)); });
  const provider = socialDataFixture({ profiles: profilesOf(2) });
  const { clock, workers } = fleet({ provider });
  await readAll(workers, ["1", "2"]);
  provider.state.balanceUsd = 0;
  clock.ms += X_FOLLOWERS_FRESH_MS;
  await readAll(workers, ["1", "2"]);
  for (let read = 0; read < 40; read += 1) {
    clock.ms += X_FOLLOWERS_RECHECK_MS;
    await readAll(workers, ["1", "2"]);
  }
  const cache = lines.filter((line) => line.metric === "social.home.x_followers");
  assert.equal(cache.length, 2, "one line in five minutes");
  const { fresh, stale, missing, blocked, blockedBy } = cache[1]!;
  assert.deepEqual({ fresh, missing, blockedBy }, { fresh: 0, missing: 0, blockedBy: "no_credits" });
  assert.ok(Number(stale) > 0 && Number(blocked) > 0);
  assert.doesNotMatch(JSON.stringify(lines), /user_1|user_2|fixture-key/);
});

test("warming takes what the fleet has for free, and pays for nothing unless it may", async () => {
  const provider = socialDataFixture({ profiles: profilesOf(5) });
  const { clock, start, workers } = fleet({ provider, count: 1 });
  await readAll(workers, ["1", "2"]);
  const later = start();
  assert.deepEqual(await later.warm(["1", "2", "3", "not-an-id"]), { unread: 1, stale: 0 });
  assert.equal(later.read(["1"]).get("1"), 10, "the first reader of this process finds it");
  clock.ms += X_FOLLOWERS_FRESH_MS;
  assert.deepEqual(await later.warm(["1", "2", "3"]), { unread: 1, stale: 2 });
  assert.deepEqual(provider.askedIds(), ["1", "2"]);

  // What it could not take is not left for a reader to pay for.
  later.read(["4"]);
  await later.settled();
  assert.deepEqual(provider.askedIds(), ["1", "2", "4"]);
});

test("a credit check that fails before anything was asked costs nothing of the day", async () => {
  const provider = socialDataFixture({ profiles: profilesOf(2) });
  const shared = memorySocialDataStore(() => Date.UTC(2026, 11, 27, 12));
  const store: SocialDataStore = { ...shared, async spend() { throw new Error("the store is away"); } };
  const { workers } = fleet({ provider, store });
  await readAll(workers, ["1", "2"]);
  assert.deepEqual([provider.askedIds(), await shared.get(["lookups:2026-12-27"])], [[], ["0"]]);
});

test("a server that stops while it warms buys nothing more", async () => {
  const provider = socialDataFixture({ profiles: profilesOf(2) });
  const stop = new AbortController();
  const shared = memorySocialDataStore(() => Date.UTC(2026, 11, 27, 12));
  const store: SocialDataStore = { ...shared, async lease(key, ttlMs) { stop.abort(); return shared.lease(key, ttlMs); } };
  const { workers: [worker] } = fleet({ provider, store, warmLookups: 20 });
  await worker.warm(["1", "2"], stop.signal);
  assert.deepEqual(provider.askedIds(), []);
  assert.deepEqual(await store.get(["lookups:2026-12-27"]), ["0"]);
  assert.ok(await shared.lease("refresh", 1), "the turn is given back");
});

test("warming pays only for what readers left of its part of the day, and never takes theirs", async () => {
  const provider = socialDataFixture({ profiles: profilesOf(40) });
  const { clock, store, workers } = fleet({ provider, count: 2, warmLookups: 20 });
  const [one, two] = workers as [XFollowerCache, XFollowerCache];
  await readAll([one], Object.keys(profilesOf(15)));
  const all = Object.keys(profilesOf(40));
  assert.deepEqual(await one.warm(all), { unread: 20, stale: 0 });
  assert.deepEqual(provider.askedIds().slice(15), ["16", "17", "18", "19", "20"], "twenty in all, in the order they came");
  assert.deepEqual(await two.warm(all), { unread: 20, stale: 0 });
  assert.equal(provider.askedIds().length, 20);
  assert.deepEqual(await store.get(["lookups:2026-12-27"]), ["20"], "what is over was never counted");

  // A reader still gets its own.
  await readAll([two], ["40"]);
  assert.equal(two.read(["40"]).get("40"), 400);
  assert.equal(provider.askedIds().length, 21);

  // The next day: what nobody read first, then the oldest.
  clock.ms += 24 * 60 * 60 * 1000;
  await one.warm(all);
  const next = provider.askedIds().slice(21);
  assert.equal(next.length, 20);
  assert.deepEqual(next.slice(0, 19), all.slice(20, 39));
});

test("an account nobody read, one without a profile and a failed read are told apart", async () => {
  const provider = socialDataFixture({ profiles: profilesOf(2) });
  const { clock, workers: [worker] } = fleet({ provider });
  await readAll([worker], ["1", "999"]);
  provider.state.failures.push("timeout");
  clock.ms += X_FOLLOWERS_FRESH_MS;
  await readAll([worker], ["1", "2"]);
  const facts = worker.facts(["1", "2", "3", "999"]);
  const told = [...facts.values()].map(({ state, failed, followers }) => [state, failed, followers]);
  assert.deepEqual(told, [["known", true, 10], ["unread", true, null], ["unread", false, null], ["none", false, null]]);
  const asked = provider.calls.length;
  await worker.settled();
  assert.equal(provider.calls.length, asked, "looking starts nothing");
  clock.ms += DISPLAY_WAIT_MS;
  await readAll([worker], ["1", "2"]);
  assert.deepEqual([...worker.facts(["1", "2"]).values()].map(({ state, failed }) => [state, failed]), [["known", false], ["known", false]]);
});
