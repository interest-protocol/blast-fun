import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import type { QueryResult, QueryResultRow } from "pg";

import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import {
  TOP_COIN_COUNTS_MAX_AGE_MS, TOP_COIN_COUNTS_RETRY_MS, TOP_COIN_COUNTS_TTL_MS, createTopCoinCounts, type TopCoinCounts, type TopCoinCountsOptions,
} from "@blast/server/modules/social/happening/top-coin-counts.ts";
import { readTopCoins } from "@blast/server/modules/social/happening/top-coins.ts";

const PATIENT = { budgetMs: 10_000 };
const SHORT = { budgetMs: 5 };
const counts = (holders: number): TopCoinCounts => new Map([["coin", { buyers_24h: 5, holders }]]);
const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

/** A hold on a clock the test moves, whose reads the test settles one by one. */
function fixture(options: TopCoinCountsOptions) {
  const clock = { ms: 1_000_000 };
  const reads: PromiseWithResolvers<TopCoinCounts>[] = [];
  const hold = createTopCoinCounts({ ...options, now: () => clock.ms });
  const read = () => hold.read(() => {
    const next = Promise.withResolvers<TopCoinCounts>();
    reads.push(next);
    return next.promise;
  });
  return { clock, reads, read };
}

test("simultaneous requests share one count read, reused until it expires", async () => {
  const { clock, reads, read } = fixture(PATIENT);
  const burst = Array.from({ length: 20 }, read);
  await tick();
  assert.equal(reads.length, 1);
  reads[0]!.resolve(counts(1));
  assert.deepEqual(new Set(await Promise.all(burst)).size, 1, "every request gets the same snapshot");
  clock.ms += TOP_COIN_COUNTS_TTL_MS - 1;
  assert.equal((await read())?.get("coin")?.holders, 1);
  assert.equal(reads.length, 1);
  clock.ms += 1;
  const next = read();
  await tick();
  assert.equal(reads.length, 2, "past a minute the next request reads again");
  reads[1]!.resolve(counts(2));
  assert.equal((await next)?.get("coin")?.holders, 2);
});

test("past the budget without earlier counts there are none, and the read that lands later serves the next request", async () => {
  const { reads, read } = fixture(SHORT);
  assert.equal(await read(), null);
  assert.equal(await read(), null);
  assert.equal(reads.length, 1, "a running read is joined, never started twice");
  reads[0]!.resolve(counts(1));
  await tick();
  assert.equal((await read())?.get("coin")?.holders, 1);
  assert.equal(reads.length, 1);
});

test("past the budget the last counts stand in until they are ten minutes old", async () => {
  const { clock, reads, read } = fixture(SHORT);
  const first = read();
  await tick();
  reads[0]!.resolve(counts(1));
  const snapshot = await first;
  clock.ms += TOP_COIN_COUNTS_MAX_AGE_MS - 1;
  assert.equal(await read(), snapshot);
  assert.equal(reads.length, 2, "while a new read runs");
  clock.ms += 1;
  assert.equal(await read(), null);
  reads[1]!.resolve(counts(2));
  await tick();
  assert.equal((await read())?.get("coin")?.holders, 2);
});

test("the budget runs from the read's start, so a request that joins a late read neither waits again nor counts as late", async (t) => {
  const previous = process.env.MISSION_CONTROL_METRICS;
  process.env.MISSION_CONTROL_METRICS = "on";
  t.after(() => {
    if (previous === undefined) delete process.env.MISSION_CONTROL_METRICS;
    else process.env.MISSION_CONTROL_METRICS = previous;
  });
  const lines = t.mock.method(console, "info", () => {});
  const { clock, reads, read } = fixture(PATIENT);
  const first = read();
  await tick();
  clock.ms += PATIENT.budgetMs;
  assert.equal(await Promise.race([read(), delay(5_000, "waited", { ref: false })]), null);
  assert.equal(lines.mock.callCount(), 0);
  reads[0]!.resolve(counts(1));
  assert.equal((await first)?.get("coin")?.holders, 1);
});

test("after a failed read the last counts serve and none starts for a minute", async () => {
  const { clock, reads, read } = fixture(PATIENT);
  const first = read();
  await tick();
  reads[0]!.resolve(counts(1));
  const snapshot = await first;
  clock.ms += TOP_COIN_COUNTS_TTL_MS;
  const failing = read();
  await tick();
  reads[1]!.reject(new Error("57014"));
  assert.equal(await failing, snapshot);
  clock.ms += TOP_COIN_COUNTS_RETRY_MS - 1;
  assert.deepEqual(await Promise.all([read(), read()]), [snapshot, snapshot]);
  assert.equal(reads.length, 2);
  clock.ms += 1;
  const retried = read();
  await tick();
  assert.equal(reads.length, 3);
  reads[2]!.resolve(counts(3));
  assert.equal((await retried)?.get("coin")?.holders, 3);
});

test("a read that fails past its budget, or never settles, also waits a minute", async () => {
  for (const fail of [(read: PromiseWithResolvers<TopCoinCounts>) => read.reject(new Error("57014")), null]) {
    const { clock, reads, read } = fixture({ ...SHORT, stuckMs: fail ? 10_000 : 20 });
    assert.equal(await read(), null);
    fail?.(reads[0]!);
    await delay(fail ? 0 : 50);
    assert.equal(await read(), null);
    assert.equal(reads.length, 1);
    clock.ms += TOP_COIN_COUNTS_RETRY_MS;
    const next = read();
    await tick();
    assert.equal(reads.length, 2);
    reads[1]!.resolve(counts(1));
    assert.equal((await next)?.get("coin")?.holders, 1);
  }
});

test("prices follow every response while both counts and the order stay one read's", async () => {
  const clock = { ms: 1_000_000 };
  let market = ["1", "1"];
  let counted = [{ coin_type: "a", buyers_24h: 5, holders: 100 }, { coin_type: "b", buyers_24h: 50, holders: 100 }];
  const db: ReadableDatabase = {
    async read<Row extends QueryResultRow>(sql: string): Promise<QueryResult<Row>> {
      const rows: unknown[] = sql.startsWith("SELECT counted.*") ? counted : market.map((price_usd, n) => ({
        coin_type: "abc"[n], presale_id: "abc"[n], name: "Coin", symbol: "COIN", icon_url: null, verified_team: false, price_usd, price_24h_usd: "1",
      }));
      return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] } as QueryResult<Row>;
    },
  };
  const hold = createTopCoinCounts({ ...PATIENT, now: () => clock.ms });
  const read = async () => (await readTopCoins(db, { clockMs: clock.ms, nowMs: clock.ms, marketCheckpoint: 1, walletServices: false }, hold))
    ?.trending.map((coin) => [coin.coin_type, coin.price_usd, coin.buyers_24h, coin.holders]);
  assert.deepEqual(await read(), [["b", "1", 50, 100], ["a", "1", 5, 100]]);
  market = ["2", "3", "4"];
  counted = [{ coin_type: "a", buyers_24h: 90, holders: 1 }, { coin_type: "b", buyers_24h: 6, holders: 900 }, { coin_type: "c", buyers_24h: 7, holders: 7 }];
  assert.deepEqual(await read(), [["b", "3", 50, 100], ["a", "2", 5, 100], ["c", "4", null, null]], "a coin priced since the count has none yet and goes last");
  clock.ms += TOP_COIN_COUNTS_TTL_MS;
  assert.deepEqual(await read(), [["a", "2", 90, 1], ["c", "4", 7, 7], ["b", "3", 6, 900]]);
});
