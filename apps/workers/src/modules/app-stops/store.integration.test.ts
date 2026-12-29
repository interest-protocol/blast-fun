// What the stop worker may read and write, as its own database role.

import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import test from "node:test";

import { adminPool, freshDatabase, watcherPool } from "../../../test/fixtures/modules/coin-registration/testing.ts";
import { createStopStore } from "./store.ts";

const skip = process.env.MISSION_CONTROL_TEST_DATABASE_URL ? false : "MISSION_CONTROL_TEST_DATABASE_URL is not set";
const id = (byte: string) => `0x${byte.repeat(32)}`;
const [EXECUTOR, OLD_EXECUTOR, ACCOUNT, MADE] = [id("e7"), id("e6"), id("ac"), id("ad")];

test("the worker reads the stops of its key and says what became of each", { skip }, async (t) => {
  const database = await freshDatabase();
  const [admin, pool] = [adminPool(database.url), watcherPool(database.url)];
  t.after(async () => {
    await Promise.all([admin.end(), pool.end()]);
    await database.drop();
  });
  const person = randomUUID();
  await admin.query("INSERT INTO social_accounts (account_id, privy_did, callsign) VALUES ($1, 'did:privy:stops', 'stops_test')", [person]);
  async function write({ executor = EXECUTOR, account = ACCOUNT as string | null, age = "1 minute" } = {}) {
    const [orderId, hash] = [randomUUID(), createHash("sha256").update(randomUUID()).digest()];
    await admin.query("INSERT INTO social_app_orders (order_id, account_id, side, asset_id, request_digest, terms) VALUES ($1, $2, 'perp_stop', 'sui:0x2::sui::SUI', $3, '{}')", [orderId, person, hash]);
    const ticket = { executor, market: id("a9"), direction: "long", stopLoss: "900", takeProfit: null, expiresAtMs: "1801000000000", salt: "05".repeat(16), fee: null };
    await admin.query("INSERT INTO social_app_perp_stops (hash, order_id, account_id, ticket, venue_account, created_at) VALUES ($1, $2, $3, $4, $5, now() - $6::interval)", [hash, orderId, person, ticket, account, age]);
    return { orderId, hash: hash.toString("hex") };
  }
  const store = createStopStore(pool, EXECUTOR);
  const open = async (sinceMs: number | null = null) => new Map((await store.open(sinceMs)).map((stop) => [stop.hash, stop]));

  const [known, making, watched, unsigned, old] = [await write(), await write({ account: null }), await write({ age: "20 days" }), await write({ age: "2 days" }), await write({ executor: OLD_EXECUTOR })];
  // Its order was signed, but the worker was away: it can stand on Sui.
  const [signed, failed] = [await write({ age: "5 days" }), await write({ age: "5 days" })];
  for (const [{ orderId }, state] of [[signed, "done"], [failed, "failed"]] as const) {
    await admin.query(`INSERT INTO social_app_order_steps (order_id, step, attempt, kind, chain, ask, pay_asset_id, pay_atoms, state, built, reference, sendable, approved_at, settled_at, transaction_id, reason, sign_until, approve_by, builds, blast_cost)
      VALUES ($1, 1, 1, 'perp_trade', 'sui', '{}', 'sui:usdc', 0, $2, '{}', $3, '\\x01', now(), now(), $3, $4, now(), now(), 1, 0)`, [orderId, state, `t-${orderId}`, state === "failed" ? "failed_on_chain" : null]);
  }
  await store.seen(watched.hash, id("71"));
  await store.seen(watched.hash, id("72"));
  let stops = await open();
  assert.deepEqual([...stops.keys()].sort(), [known.hash, making.hash, watched.hash, signed.hash].sort());
  assert.ok(!stops.has(unsigned.hash) && !stops.has(old.hash));
  assert.equal(stops.get(watched.hash)!.ticketId, id("71"));
  assert.equal(stops.get(known.hash)!.stop.stopLoss, 900n);
  assert.equal(stops.get(making.hash)!.accountId, null);
  assert.deepEqual([...(await open(Date.now() - 600_000)).keys()].sort(), [known.hash, making.hash].sort());

  // The order that makes the account settles, and the stop has its account.
  await admin.query(`INSERT INTO social_app_perp_accounts (venue, venue_account, account_id, key_id, number, initial_shared_version, order_id, transaction_id, bytes, signature)
    VALUES ('aftermath', $1, $2, $3, 5, 7, $4, 'transaction', '\\x01', '\\x01')`, [MADE, person, id("ca"), making.orderId]);
  assert.equal((await open()).get(making.hash)!.accountId, MADE);

  await store.progress(watched.hash, "stop_loss", 1_798_420_000_000, "no_liquidity");
  await store.signed(watched.hash, "first");
  await store.signed(watched.hash, "second");
  const { reached, reachedAtMs, problem, transactionIds } = (await open()).get(watched.hash)!;
  assert.deepEqual([reached, reachedAtMs, problem, transactionIds], ["stop_loss", 1_798_420_000_000, "no_liquidity", ["first", "second"]]);
  await store.progress(watched.hash, null, null, null);
  await store.ended(watched.hash, "ran");
  const leftPart = async () => (await admin.query("SELECT left_part FROM social_app_perp_stop_runs WHERE hash = $1", [Buffer.from(watched.hash, "hex")])).rows[0].left_part;
  assert.equal(await leftPart(), null, "nobody has read it yet");
  await store.left(watched.hash, true);
  assert.equal(await leftPart(), true);
  stops = await open();
  assert.ok(!stops.has(watched.hash));

  await store.watched(1_000);
  await store.watched(2_000);
  assert.deepEqual((await admin.query("SELECT executor, watched_at FROM social_app_perp_stop_service")).rows, [{ executor: EXECUTOR, watched_at: new Date(2_000) }]);
  // The proof of whose account it is stays with the web server.
  await assert.rejects(pool.query("SELECT bytes FROM social_app_perp_accounts"), { code: "42501" });
  await assert.rejects(pool.query("DELETE FROM social_app_perp_stops"), { code: "42501" });
  await assert.rejects(pool.query("SELECT sendable FROM social_app_order_steps"), { code: "42501" });
});
