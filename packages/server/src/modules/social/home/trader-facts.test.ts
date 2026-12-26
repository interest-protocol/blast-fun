import assert from "node:assert/strict";
import test from "node:test";

import { appHomeCoinSchema } from "@blast/core/modules/social/contracts/app-home.ts";
import { creatorLineOf, creatorOf } from "@blast/server/modules/social/home/creator-facts.ts";
import { noteLeaderboard, PRO_SET_FRESH_MS, PRO_SET_MAX_AGE_MS, PRO_SET_RECHECK_MS, type ProSet, readProTraders, resetProTraders } from "@blast/server/modules/social/home/pro-traders.ts";
import { createXFollowerCache, X_FOLLOWERS_FRESH_MS, X_FOLLOWERS_MAX_ENTRIES, X_FOLLOWERS_MAX_QUEUED, X_FOLLOWERS_RETRY_MS, X_USERS_PER_REQUEST } from "@blast/server/modules/social/home/x-followers.ts";

const wallet = `0x${"a".repeat(64)}`;

test("a creator keeps what the schema accepts and drops the rest, never the row", () => {
  const creator = creatorOf({ coin_type: "0x1::a::A", creator: wallet, launches: 4, graduated: 1,
    account_id: "acct", callsign: "degen", x_handle: "@blast_fun", avatar_url: "data:image/png;base64,xx" }, 9_100);
  assert.deepEqual(creator, { address: wallet, callsign: "degen", x_handle: "blast_fun", avatar_url: null, x_followers: 9_100, launches: 4, graduated: 1 });
  const unnamed = creatorOf({ coin_type: "0x1::a::A", creator: wallet, launches: 0, graduated: 0,
    account_id: null, callsign: null, x_handle: "not a handle!", avatar_url: null }, null);
  assert.equal(unnamed.x_handle, null);
  // Older clients and the new fields: the row still parses with or without them.
  const shape = appHomeCoinSchema.shape;
  assert.ok(shape.creator.safeParse(creator).success && shape.creator.safeParse(undefined).success && shape.creator.safeParse(null).success);
  assert.ok(shape.pro_traders.safeParse(7).success && !shape.pro_traders.safeParse(-1).success);
});

test("a coin made for an X account names that account, also while nobody knows who owns its fee cap", () => {
  const account = { x_handle: "frogdad", x_followers: null, launches: 0, graduated: 0 };
  const line = creatorLineOf("0x1::a::A", { creators: new Map(), unclaimed: new Set() }, new Map([["0x1::a::A", account]]));
  assert.deepEqual(line, { creator: null, made_for: account });
});

/** The ids a SocialData users-by-ids call asked for, and its answer. */
const askedIds = (init?: RequestInit) => (JSON.parse(String(init?.body)) as { ids: string[] }).ids;
const users = (ids: readonly string[], followers: (id: string) => number) =>
  Response.json({ users: ids.map((id) => ({ id_str: id, followers_count: followers(id) })) });

test("X followers: readers never wait, one batched request, hourly refresh, a spend cap and a retry pause", async () => {
  let nowMs = Date.UTC(2026, 11, 8, 12);
  const calls: string[][] = [];
  let fail = false;
  const cache = createXFollowerCache({
    token: "t".repeat(40), dailyLookups: 4, now: () => nowMs,
    fetch: async (url, init) => {
      assert.equal(url, "https://api.socialdata.tools/twitter/users-by-ids");
      assert.equal(init?.method, "POST");
      assert.equal(new Headers(init?.headers).get("authorization"), `Bearer ${"t".repeat(40)}`);
      const ids = askedIds(init);
      calls.push(ids);
      if (fail) return new Response("{}", { status: 429 });
      // SocialData leaves out an account it cannot show (here id 5).
      return users(ids.filter((id) => id !== "5"), (id) => Number(id) * 10);
    },
  });
  assert.equal(cache.read(["1", "2", "bad", "2"]).size, 0, "first read answers from the empty cache");
  await cache.settled();
  assert.deepEqual([...cache.read(["1", "2"])], [["1", 10], ["2", 20]]);
  assert.deepEqual(calls, [["1", "2"]]);

  // An id SocialData does not return waits like any other, so it does not burn the cap twice.
  cache.read(["5"]);
  await cache.settled();
  cache.read(["5"]);
  await cache.settled();
  assert.equal(calls.length, 2, "an id left out is not asked again within the hour");

  // A refused call costs nothing against the cap and its ids wait for the pause, then go again.
  fail = true;
  cache.read(["3"]);
  await cache.settled();
  assert.equal(calls.length, 3);
  cache.read(["3"]);
  await cache.settled();
  assert.equal(calls.length, 3, "after a failure the next request waits");
  fail = false;
  nowMs += X_FOLLOWERS_RETRY_MS;
  cache.read(["4"]);
  await cache.settled();
  assert.deepEqual(calls[3], ["3"], "the refunded id goes first and fills the day's cap (4)");
  assert.deepEqual([...cache.read(["3", "4"])], [["3", 30]], "the cap stops the fifth id");
  await cache.settled();
  assert.equal(calls.length, 4);

  // An hour later counts are stale but still show while they refresh; the cap holds for the day.
  nowMs += X_FOLLOWERS_FRESH_MS;
  assert.equal(cache.read(["1"]).get("1"), 10);
  await cache.settled();
  assert.equal(calls.length, 4, "the day's cap is spent");
  // A new UTC day resets the cap.
  nowMs += 24 * 60 * 60 * 1000;
  assert.equal(cache.read(["1", "4"]).get("1"), 10);
  await cache.settled();
  assert.deepEqual(calls[4], ["4", "1"], "the id left waiting yesterday goes first");
  assert.deepEqual([...cache.read(["1", "4"])], [["1", 10], ["4", 40]]);
  // A 404 (no user found) is an answer: its ids wait an hour, not a minute.
  let notFound = 0;
  const gone = createXFollowerCache({ token: "t".repeat(40), dailyLookups: 10, now: () => nowMs, fetch: async () => {
    notFound += 1;
    return Response.json({ message: "User not found" }, { status: 404 });
  } });
  gone.read(["6"]);
  await gone.settled();
  nowMs += X_FOLLOWERS_RETRY_MS;
  assert.equal(gone.read(["6"]).size, 0);
  await gone.settled();
  assert.equal(notFound, 1, "a 404 is not retried after the pause");
  // An id asked for again while its request is in flight is sent once.
  const sent: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const once = createXFollowerCache({ token: "t".repeat(40), dailyLookups: 10, now: () => nowMs, fetch: async (_url, init) => {
    const ids = askedIds(init);
    sent.push(...ids);
    await gate;
    return users(ids, () => 1);
  } });
  once.read(["7"]);
  once.read(["7"]);
  release();
  await once.settled();
  assert.deepEqual(sent, ["7"]);
  // A call that breaks after it may have reached SocialData (a timeout) keeps its cost.
  const asked: string[] = [];
  let timeouts = true;
  const unsure = createXFollowerCache({ token: "t".repeat(40), dailyLookups: 2, now: () => nowMs, fetch: async (_url, init) => {
    const ids = askedIds(init);
    asked.push(ids.join(","));
    if (timeouts) throw new Error("timeout");
    return users(ids, () => 2);
  } });
  unsure.read(["8"]);
  await unsure.settled();
  nowMs += X_FOLLOWERS_RETRY_MS;
  timeouts = false;
  unsure.read(["8", "9"]);
  await unsure.settled();
  assert.deepEqual(asked, ["8", "8"], "the retry of id 8 spends the day's second lookup, so id 9 waits");
  assert.equal(unsure.read(["8"]).get("8"), 2);
  // The queue and the kept counts are bounded.
  const bigAsk: string[][] = [];
  const big = createXFollowerCache({ token: "t".repeat(40), dailyLookups: 100_000, now: () => nowMs, fetch: async (_url, init) => {
    const ids = askedIds(init);
    bigAsk.push(ids);
    return users(ids, () => 1);
  } });
  const many = Array.from({ length: X_FOLLOWERS_MAX_ENTRIES + 500 }, (_, index) => String(index + 1));
  big.read(many.slice(0, X_FOLLOWERS_MAX_QUEUED + 5));
  await big.settled();
  assert.equal(bigAsk.flat().length, X_FOLLOWERS_MAX_QUEUED, "ids past the queue limit wait for a later read");
  assert.ok(bigAsk.every((ids) => ids.length <= X_USERS_PER_REQUEST));
  for (let start = X_FOLLOWERS_MAX_QUEUED; start < many.length; start += X_FOLLOWERS_MAX_QUEUED) {
    big.read(many.slice(start, start + X_FOLLOWERS_MAX_QUEUED));
    await big.settled();
  }
  assert.equal(big.read(["1"]).size, 0, "the oldest count is dropped past the entry limit");
  assert.equal(createXFollowerCache({ token: null, dailyLookups: 10, fetch: async () => { throw new Error("never"); } }).read(["1"]).size, 0);
});

test("X handles ride the same users-by-ids call as followers; a bad handle is dropped; made_for is optional", async () => {
  const calls: string[][] = [];
  const cache = createXFollowerCache({ token: "t".repeat(40), dailyLookups: 10, now: () => Date.UTC(2026, 11, 8, 12), fetch: async (_url, init) => {
    const ids = askedIds(init);
    calls.push(ids);
    return Response.json({ users: [{ id_str: "11", screen_name: "frog_dad", followers_count: 48_000 }, { id_str: "12", screen_name: "not a handle!", followers_count: 3 }] });
  } });
  assert.equal(cache.handles(["11", "12"]).size, 0, "readers never wait");
  assert.equal(cache.read(["11", "12"]).size, 0);
  await cache.settled();
  assert.deepEqual(calls, [["11", "12"]], "handles and followers share one request");
  assert.deepEqual([...cache.handles(["11", "12"])], [["11", "frog_dad"]]);
  assert.deepEqual([...cache.read(["11", "12"])], [["11", 48_000], ["12", 3]]);
  assert.equal(calls.length, 1, "fresh entries ask nothing more");
  const madeFor = appHomeCoinSchema.shape.made_for;
  assert.ok(madeFor.safeParse(undefined).success, "older servers send no made_for");
  assert.ok(madeFor.safeParse({ x_handle: "frog_dad", x_followers: null, launches: 0, graduated: 0 }).success);
  assert.ok(!madeFor.safeParse({ x_handle: "12345 678", x_followers: null, launches: 0, graduated: 0 }).success, "never a raw id or a bad handle");
});

const acct = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

test("pro traders count accounts holding each coin from the fleet's daily set", async () => {
  let shared: ProSet | null = null;
  const store = { get: async () => shared, put: async (set: ProSet) => { shared = set; } };
  let walletReads = 0;
  let walletsFail = false;
  const db = { read: async (sql: string) => {
    if (sql.includes("coin_balances")) return { rows: [{ coin_type: "A", owner: "w1" }, { coin_type: "A", owner: "w2" }, { coin_type: "A", owner: "w3" }, { coin_type: "B", owner: "w3" }] };
    walletReads += 1;
    if (walletsFail) throw new Error("replica down");
    return { rows: [{ account_id: acct(1), address: "w1" }, { account_id: acct(1), address: "w2" }, { account_id: acct(2), address: "w3" }] };
  } } as never;

  resetProTraders(store);
  assert.equal(await readProTraders(db, ["A"], 0), null, "no set before the leaderboard is served");
  await noteLeaderboard([], 0);
  assert.equal(shared, null, "an answer with nobody in profit is not kept");

  // One process takes the set; another (a fresh process on the same store) counts against it.
  await noteLeaderboard([acct(1), acct(2)], 0);
  resetProTraders(store);
  await noteLeaderboard([acct(9)], PRO_SET_FRESH_MS - 1);
  assert.deepEqual(shared!.accountIds, [acct(1), acct(2)], "a fresh set is not replaced");
  // The stored ranking's reader runs only when the set is due, not on every serve.
  let rankingReads = 0;
  await noteLeaderboard(async () => { rankingReads += 1; return [acct(9)]; }, 1);
  assert.equal(rankingReads, 0, "a fresh set skips the ranking read");
  walletsFail = true;
  await assert.rejects(readProTraders(db, ["A"], 1));
  walletsFail = false;
  assert.deepEqual([...(await readProTraders(db, ["A", "B", "C"], 2))!], [["A", 2], ["B", 1]], "a failed wallet read is tried again");
  await readProTraders(db, ["A"], 3);
  assert.equal(walletReads, 2, "wallets are read once a minute, not per page");
  await readProTraders(db, ["A"], 3 + PRO_SET_RECHECK_MS);
  assert.equal(walletReads, 3, "a minute on, wallets are read again, so an account gone private stops counting");

  // A day on, the next leaderboard serve replaces it; a set two days old is dropped.
  await noteLeaderboard([acct(2)], PRO_SET_FRESH_MS + PRO_SET_RECHECK_MS);
  assert.deepEqual(shared!.accountIds, [acct(2)]);
  resetProTraders(store);
  assert.equal(await readProTraders(db, ["A"], PRO_SET_FRESH_MS + PRO_SET_RECHECK_MS + PRO_SET_MAX_AGE_MS), null);

  // A set taken while the store was down is published on the next serve once it is back.
  let down = true;
  let stored: ProSet | null = null;
  const flaky = { get: async () => { if (down) throw new Error("down"); return stored; },
    put: async (set: ProSet) => { if (down) throw new Error("down"); stored = set; } };
  resetProTraders(flaky);
  await noteLeaderboard([acct(3)], 0);
  assert.equal(stored, null);
  assert.ok(await readProTraders(db, ["A"], 1), "the process keeps its own set during the outage");
  down = false;
  await noteLeaderboard([acct(4)], 2);
  assert.deepEqual(stored!.accountIds, [acct(3)], "the unpublished fresh set is published, not replaced");
  // A republish never overwrites a set another process stored meanwhile.
  const theirs: ProSet = { takenMs: 2, accountIds: [acct(6)] };
  const race = { get: async () => null, put: async (set: ProSet, onlyIfAbsent?: boolean) => { if (!(onlyIfAbsent && stored)) stored = set; } };
  resetProTraders(race);
  stored = null;
  await noteLeaderboard([acct(7)], 0);
  stored = theirs;
  await readProTraders(db, ["A"], PRO_SET_RECHECK_MS);
  await noteLeaderboard([acct(8)], 1 + PRO_SET_RECHECK_MS);
  assert.deepEqual(stored!.accountIds, [acct(6)], "the recovery write goes only into an empty key");
  resetProTraders(flaky);
  stored = null;
  await noteLeaderboard([acct(3)], 0);
  // The store loses its key: the held fresh set goes back out on the next serve.
  stored = null;
  await readProTraders(db, ["A"], 2 + PRO_SET_RECHECK_MS);
  await noteLeaderboard([acct(5)], 3 + PRO_SET_RECHECK_MS);
  assert.deepEqual(stored!.accountIds, [acct(3)], "a lost key is republished from the held set");
  resetProTraders();
});
