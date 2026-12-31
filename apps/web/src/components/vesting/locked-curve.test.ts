import assert from "node:assert/strict";
import { test } from "node:test";
import type { DirectoryRow } from "#web/lib/vesting/directory.ts";
import { YEAR, dateTicks, lockedAt, lockedCurve, lockingRows, nextRelease, releasedIn, spanUnit, valueTicks } from "#web/lib/vesting/locked-curve.ts";

const DAY = 86_400_000;
const now = Date.UTC(2027, 0, 10);
const base: DirectoryRow = {
  schedule_id: "a", coin_type: "0x2::a::A", coin_symbol: "A", coin_name: "A", coin_icon_url: null, created_timestamp_ms: null, created_digest: null,
  coin_decimals: 2, indexed: true, status: "active", creator: "alice", beneficiary: "bob", cancel_cap_id: null, refund_recipient: null,
  total: "100000", released: "0", refunded: "0",
  terms: { kind: "checkpoints", checkpoints: [{ timestamp_ms: String(now + 2 * DAY), cumulative_amount: "40000" }, { timestamp_ms: String(now + 200 * DAY), cumulative_amount: "100000" }] },
};
const stream: DirectoryRow = { ...base, schedule_id: "b", terms: { kind: "linear", start_ms: String(now - 100 * DAY), period_ms: "1", periods: String(200 * DAY), cliff_ms: "0" } };

test("the line stays flat between releases, and drops on their day", () => {
  const curve = lockedCurve([base], now)!;
  assert.deepEqual([curve.from, curve.to], [now, now + 200 * DAY]);
  assert.deepEqual(curve.points.map(({ at, locked }) => [at - now, locked]), [
    [0, 1000], [2 * DAY - 1, 1000], [2 * DAY, 600], [200 * DAY - 1, 600], [200 * DAY, 0],
  ]);
});

test("vestings add up, and ended ones lock nothing", () => {
  const rows = [base, stream, { ...base, schedule_id: "c", status: "canceled" as const, refunded: base.total }];
  const locking = lockingRows(rows, BigInt(now))!;
  assert.equal(locking.length, 2);
  assert.equal(lockedAt(locking, now), 1500);
  assert.equal(lockedAt(locking, now + YEAR), 0);
});

test("one that can't be read leaves no total", () => {
  assert.equal(lockingRows([base, { ...base, coin_decimals: null }], BigInt(now)), null);
  assert.equal(lockingRows([{ ...base, released: "1" }], BigInt(now)), null, "an indexed release ahead of the browser's clock");
});

test("the next release is what comes free at its own moment, near or far, and nothing later that day", () => {
  const sameDay = { ...base, schedule_id: "d", terms: { kind: "checkpoints" as const, checkpoints: [{ timestamp_ms: String(now + 2 * DAY + 3_600_000), cumulative_amount: "100000" }] } };
  assert.deepEqual(nextRelease([base, sameDay, stream], now), { at: now + 2 * DAY, amount: 400, daily: false });
  assert.deepEqual(nextRelease([base, { ...base, schedule_id: "e" }], now), { at: now + 2 * DAY, amount: 800, daily: false }, "two at the same moment add up");
  assert.deepEqual(nextRelease([stream], now), { at: null, amount: 5, daily: true }, "coins that stream out have no day");
  assert.equal(nextRelease([], now), null);
  const hours = { ...base, terms: { kind: "checkpoints" as const, checkpoints: [{ timestamp_ms: String(now + 3_600_000), cumulative_amount: "10000" }, { timestamp_ms: String(now + 4 * 3_600_000), cumulative_amount: "30000" }] }, total: "30000" };
  assert.deepEqual(nextRelease([hours], now), { at: now + 3_600_000, amount: 100, daily: false });
});

// Fails if amounts are subtracted once they are numbers: 100 atoms out of 10^18 came to 128.
test("a small release of a very large vesting is exact", () => {
  const total = "1000000000000000000";
  const vast = { ...base, coin_decimals: 0, total, terms: { kind: "checkpoints" as const, checkpoints: [{ timestamp_ms: String(now + 2 * DAY), cumulative_amount: "100" }, { timestamp_ms: String(now + 200 * DAY), cumulative_amount: total }] } };
  assert.deepEqual(nextRelease([vast], now), { at: now + 2 * DAY, amount: 100, daily: false });
  assert.equal(releasedIn([vast], now, "month", now).amount, 100);
});

test("coins that will stream out are told by their first day, not their first moment", () => {
  const later = { ...stream, terms: { ...stream.terms, start_ms: String(now + 10 * DAY) } } as DirectoryRow;
  const next = nextRelease([later], now)!;
  assert.deepEqual([next.amount, next.daily], [5, true]);
  assert.ok(next.at! >= now + 10 * DAY && next.at! < now + 10 * DAY + 3_600_000);
  // With coins that all come free at that same moment there is one amount for the moment.
  const same = { ...base, schedule_id: "f", terms: { kind: "checkpoints" as const, checkpoints: [{ timestamp_ms: String(next.at), cumulative_amount: "100000" }] } };
  assert.deepEqual(nextRelease([later, same], now), { at: next.at, amount: 1000.01, daily: false });
});

// Fails if a stream's daily amount counts what built up while it waited: 100 coins over ten days that wait five said 59 a day.
test("a stream that waits first frees all that built up at once, then a day's part each day", () => {
  const waits = { ...stream, coin_decimals: 9, total: "100000000000", terms: { kind: "linear" as const, start_ms: String(now), period_ms: "1", periods: String(10 * DAY), cliff_ms: String(5 * DAY) } };
  assert.deepEqual(nextRelease([waits], now), { at: now + 5 * DAY, amount: 50, daily: false });
  const after = nextRelease([waits], now + 6 * DAY)!;
  assert.deepEqual([after.at, Math.round(after.amount), after.daily], [null, 10, true]);
});

// Fails if a stream too small to free anything on its first day says that nothing comes next.
test("a release that is coming is never zero", () => {
  const two = { ...stream, coin_decimals: 0, total: "2", terms: { kind: "linear" as const, start_ms: String(now + DAY), period_ms: "1", periods: String(4 * DAY), cliff_ms: "0" } };
  assert.deepEqual(nextRelease([two], now), { at: now + 3 * DAY, amount: 1, daily: false });
});

test("a month tells what comes free in it, never what already has", () => {
  assert.equal(releasedIn([base], now + 5 * DAY, "month", now).amount, 400);
  assert.equal(releasedIn([base], now + 40 * DAY, "month", now).amount, 0);
  assert.equal(Math.round(releasedIn([stream], now, "month", now).amount), 110, "from now, not from the 1st");
});

test("a long line is read by month and a short one by day, with few round dates and values", () => {
  assert.equal(spanUnit({ from: now, to: now + YEAR }), "month");
  assert.equal(spanUnit({ from: now, to: now + 30 * DAY }), "day");
  const ticks = dateTicks({ from: now, to: now + 2 * YEAR }, 5).map(at => new Date(at).toISOString().slice(0, 7));
  assert.deepEqual(ticks, ["2027-07", "2028-01", "2028-07"]);
  assert.deepEqual(valueTicks(117_100), [0, 50_000, 100_000]);
  assert.deepEqual(valueTicks(0), [0]);
});

test("a schedule with more releases than the plot can show is still drawn whole", () => {
  const curve = lockedCurve([{ ...base, total: "10000000", terms: { kind: "linear", start_ms: String(now), period_ms: "60000", periods: "100000", cliff_ms: "0" } }], now)!;
  assert.ok(curve.points.length < 1000);
  assert.equal(curve.points.at(-1)!.locked, 0);
});
