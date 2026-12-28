import assert from "node:assert/strict";
import test from "node:test";

import { appHomeCoinSchema } from "@blast/core/modules/social/contracts/app-home.ts";
import { creatorLineOf, creatorOf } from "@blast/server/modules/social/home/creator-facts.ts";
import { noteLeaderboard, PRO_SET_FRESH_MS, PRO_SET_MAX_AGE_MS, PRO_SET_RECHECK_MS, type ProSet, readProTraders, resetProTraders } from "@blast/server/modules/social/home/pro-traders.ts";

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

test("a coin's made_for is optional and never carries a raw id", () => {
  const madeFor = appHomeCoinSchema.shape.made_for;
  assert.ok(madeFor.safeParse(undefined).success, "older servers send no made_for");
  assert.ok(madeFor.safeParse({ x_handle: "frog_dad", x_followers: null, launches: 0, graduated: 0 }).success);
  assert.ok(!madeFor.safeParse({ x_handle: "12345 678", x_followers: null, launches: 0, graduated: 0 }).success);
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
