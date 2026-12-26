import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import test, { type TestContext } from "node:test";
import type { QueryResult, QueryResultRow } from "pg";

import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import {
  TOP_COIN_COUNTS_MAX_AGE_MS, TOP_COIN_COUNTS_MISSING_LOG_MS, TOP_COIN_COUNTS_RETRY_MS, TOP_COIN_COUNTS_SLOW_MS, TOP_COIN_COUNTS_TTL_MS, createTopCoinCounts, type TopCoinCounts, type TopCoinCountsOptions,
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

/** The metrics recorded during the test, each without its level and time. */
function recorded(t: TestContext) {
  const previous = process.env.MISSION_CONTROL_METRICS;
  process.env.MISSION_CONTROL_METRICS = "on";
  t.after(() => {
    if (previous === undefined) delete process.env.MISSION_CONTROL_METRICS;
    else process.env.MISSION_CONTROL_METRICS = previous;
  });
  const lines: Record<string, unknown>[] = [];
  t.mock.method(console, "info", (line: string) => {
    lines.push(JSON.parse(line, (key, value: unknown) => key === "level" || key === "at" ? undefined : value));
  });
  return (metric: string) => lines.filter((line) => line.metric === metric);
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
  const lines = recorded(t);
  const { clock, reads, read } = fixture(PATIENT);
  const first = read();
  await tick();
  clock.ms += PATIENT.budgetMs;
  assert.equal(await Promise.race([read(), delay(5_000, "waited", { ref: false })]), null);
  assert.deepEqual(lines("social.source"), []);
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

test("a read that fails after its budget is recorded as failed, not only as late", async (t) => {
  const lines = recorded(t);
  const { clock, reads, read } = fixture(SHORT);
  assert.equal(await read(), null);
  assert.deepEqual(lines("social.top_coin_counts"), [], "nothing until the read ends");
  clock.ms += 8_000;
  reads[0]!.reject(new Error("query failed", { cause: Object.assign(new Error("canceling statement"), { code: "57014" }) }));
  await tick();
  assert.deepEqual(lines("social.top_coin_counts"), [{ metric: "social.top_coin_counts", outcome: "failed", error: "57014", durationMs: 8_000, slow: true }]);
  assert.deepEqual(lines("social.source"), [{ metric: "social.source", source: "top_coin_counts", outcome: "late" }]);
});

test("a read that never settles is recorded once, even if it lands later", async (t) => {
  const lines = recorded(t);
  const { reads, read } = fixture({ ...SHORT, stuckMs: 20 });
  assert.equal(await read(), null);
  await delay(50);
  reads[0]!.resolve(counts(1));
  await tick();
  assert.deepEqual(lines("social.top_coin_counts").map(({ outcome, error }) => [outcome, error]), [["failed", "never_settled"]]);
});

test("a slow read that lands is recorded once, with how long it took and how many coins it counted", async (t) => {
  const lines = recorded(t);
  const { clock, reads, read } = fixture(SHORT);
  assert.equal(await read(), null);
  assert.equal(await read(), null);
  clock.ms += 3_000;
  reads[0]!.resolve(counts(1));
  await tick();
  assert.equal((await read())?.size, 1);
  assert.deepEqual(lines("social.top_coin_counts"), [{ metric: "social.top_coin_counts", outcome: "ok", durationMs: 3_000, slow: false, coins: 1 }]);
});

test("a read of half the statement timeout or more is recorded as slow, landed or failed", async (t) => {
  const lines = recorded(t);
  for (const lands of [true, false]) for (const durationMs of [TOP_COIN_COUNTS_SLOW_MS - 1, TOP_COIN_COUNTS_SLOW_MS]) {
    const { clock, reads, read } = fixture(PATIENT);
    const reading = read();
    await tick();
    clock.ms += durationMs;
    if (lands) reads[0]!.resolve(counts(1));
    else reads[0]!.reject(new Error("57014"));
    await reading;
  }
  assert.deepEqual(lines("social.top_coin_counts").map(({ outcome, durationMs, slow }) => [outcome, durationMs, slow]),
    [["ok", 3_999, false], ["ok", 4_000, true], ["failed", 3_999, false], ["failed", 4_000, true]]);
});

test("responses without counts are recorded at most once a minute, and say whether any were ever read", async (t) => {
  const lines = recorded(t);
  const { clock, reads, read } = fixture(SHORT);
  const missing = () => lines("social.top_coin_counts.missing").map(({ reason }) => reason);
  assert.deepEqual(await Promise.all([read(), read(), read()]), [null, null, null]);
  clock.ms += TOP_COIN_COUNTS_MISSING_LOG_MS - 1;
  assert.equal(await read(), null);
  assert.deepEqual(missing(), ["none_yet"]);
  clock.ms += 1;
  assert.equal(await read(), null);
  assert.deepEqual(missing(), ["none_yet", "none_yet"]);
  reads[0]!.resolve(counts(1));
  await tick();
  const readAtMs = clock.ms - TOP_COIN_COUNTS_MISSING_LOG_MS;
  clock.ms = readAtMs + TOP_COIN_COUNTS_MAX_AGE_MS - 1;
  assert.equal((await read())?.size, 1);
  assert.equal(missing().length, 2, "older counts that still serve are not missing");
  clock.ms += 1;
  assert.deepEqual(await Promise.all([read(), read()]), [null, null]);
  assert.deepEqual(missing(), ["none_yet", "none_yet", "too_old"]);
});

test("prices follow every response while both counts and the order stay one read's", async () => {
  const clock = { ms: 1_000_000 };
  let market = ["1", "1"];
  let counted = [{ coin_type: "a", buyers_24h: 5, holders: 100 }, { coin_type: "b", buyers_24h: 50, holders: 100 }];
  let countReads = 0;
  const countReader: ReadableDatabase = {
    async read<Row extends QueryResultRow>(sql: string): Promise<QueryResult<Row>> {
      countReads += 1;
      assert.ok(sql.startsWith("SELECT counted.*"));
      return { rows: counted as unknown[], rowCount: counted.length, command: "SELECT", oid: 0, fields: [] } as QueryResult<Row>;
    },
  };
  const db = {
    countReader,
    async read<Row extends QueryResultRow>(sql: string): Promise<QueryResult<Row>> {
      assert.ok(!sql.startsWith("SELECT counted.*"));
      const rows: unknown[] = market.map((price_usd, n) => ({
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
  assert.equal(countReads, 1, "the fresh count is reused");
  clock.ms += TOP_COIN_COUNTS_TTL_MS;
  assert.deepEqual(await read(), [["a", "2", 90, 1], ["c", "4", 7, 7], ["b", "3", 6, 900]]);
  assert.equal(countReads, 2, "one count refresh after expiry");
});
