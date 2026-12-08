import assert from "node:assert/strict";
import test from "node:test";

import { appHomeCoinSchema } from "@blast/core/modules/social/contracts/app-home.ts";
import { creatorOf } from "@blast/server/modules/social/home/creator-facts.ts";
import { noteLeaderboard, PRO_SET_FRESH_MS, readProTraders, resetProTraders } from "@blast/server/modules/social/home/pro-traders.ts";
import { createXFollowerCache, X_FOLLOWERS_FRESH_MS } from "@blast/server/modules/social/home/x-followers.ts";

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

test("X followers: readers never wait, one batched request, daily refresh, a spend cap and a retry pause", async () => {
  let nowMs = Date.UTC(2026, 11, 8, 12);
  const calls: string[] = [];
  let fail = false;
  const cache = createXFollowerCache({
    token: "t".repeat(40), dailyLookups: 3, now: () => nowMs,
    fetch: async (url) => {
      calls.push(url);
      if (fail) return new Response("{}", { status: 429 });
      const ids = new URL(url).searchParams.get("ids")!.split(",");
      return Response.json({ data: ids.map((id) => ({ id, public_metrics: { followers_count: Number(id) * 10 } })) });
    },
  });
  assert.equal(cache.read(["1", "2", "bad", "2"]).size, 0, "first read answers from the empty cache");
  await cache.settled();
  assert.deepEqual([...cache.read(["1", "2"])], [["1", 10], ["2", 20]]);
  assert.equal(calls.length, 1);
  assert.match(calls[0]!, /ids=1,2&user\.fields=public_metrics$/);
  cache.read(["3", "4"]);
  await cache.settled();
  assert.equal(calls.length, 2);
  assert.deepEqual([...cache.read(["3", "4"])], [["3", 30]], "the daily cap (3) stops the fourth id");
  await cache.settled();
  assert.equal(calls.length, 2);
  nowMs += X_FOLLOWERS_FRESH_MS;
  fail = true;
  assert.equal(cache.read(["1"]).get("1"), 10, "a stale count still shows while it refreshes");
  await cache.settled();
  cache.read(["1"]);
  await cache.settled();
  assert.equal(calls.length, 3, "after a failure the next request waits");
  assert.equal(createXFollowerCache({ token: null, dailyLookups: 10, fetch: async () => { throw new Error("never"); } }).read(["1"]).size, 0);
});

test("pro traders count accounts holding each coin from the leaderboard's daily set", async () => {
  resetProTraders();
  const db = { read: async (sql: string) => (sql.includes("coin_balances")
    ? { rows: [{ coin_type: "A", owner: "w1" }, { coin_type: "A", owner: "w2" }, { coin_type: "A", owner: "w3" }, { coin_type: "B", owner: "w3" }] }
    : { rows: [{ account_id: "p1", address: "w1" }, { account_id: "p1", address: "w2" }, { account_id: "p2", address: "w3" }] }) } as never;
  assert.equal(await readProTraders(db, ["A"]), null, "no set before the leaderboard is served");
  noteLeaderboard(["p1", "p2"], 0);
  noteLeaderboard(["p9"], PRO_SET_FRESH_MS - 1);
  assert.deepEqual([...(await readProTraders(db, ["A", "B", "C"]))!], [["A", 2], ["B", 1]]);
  resetProTraders();
});
