import { lockedSchedules, releaseDate } from "#web/lib/vesting/discovery.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { lockedRecipients, coinSummary, developerRole, devVested, duration, matchesScope, timeline, nextRelease, payable, timing, type DirectoryRow } from "#web/lib/vesting/directory.ts";

const row: DirectoryRow = {
  schedule_id: "id", coin_type: "0x2::sui::SUI", coin_symbol: "SUI", coin_name: "Sui", coin_icon_url: null,
  created_timestamp_ms: null, created_digest: null, coin_decimals: 9, indexed: true, status: "active",
  creator: "alice", developer: "alice", beneficiary: "bob", cancel_cap_id: null, refund_recipient: null,
  total: "100", released: "15", refunded: "0",
  terms: { kind: "linear", start_ms: "0", period_ms: "1000", periods: "10", cliff_ms: "2500" },
};

test("a release is payable only to the active recipient after cliff catch-up", () => {
  assert.equal(nextRelease({ ...row, released: "0" }, 2000n), 2500n);
  assert.equal(coinSummary([row], 2000n), null, "an indexed release ahead of browser time is not a zero balance");
  assert.equal(payable(row, "bob", 2499n), false);
  assert.equal(payable(row, "bob", 2500n), true);
  assert.equal(payable(row, "alice", 2500n), false);
  assert.equal(payable(row, null, 2500n), false);
  assert.equal(nextRelease({ ...row, total: "1", released: "0" }, 2500n), 10000n);
  assert.equal(timing(row, 10000n), "Fully unlocked");
});

test("coin totals exclude refunds and separate liquid claims from locked principal", () => {
  const canceled = { ...row, status: "canceled" as const, refunded: "85", developer: "bob" };
  assert.equal(payable(canceled, "bob", 3000n), false);
  assert.deepEqual(coinSummary([row, canceled], 3000n), { locked: 70n, ready: 15n, made: true, receives: false });
  assert.equal(coinSummary([row, { ...row, coin_type: "other" }], 3000n), null);
  assert.equal(coinSummary([row, { ...row, coin_decimals: 6 }], 3000n), null);
  assert.equal(coinSummary([], 0n), null);
});

test("only the indexed creator identifies the developer, with separate roles", () => {
  assert.equal(developerRole(row), "Dev created");
  assert.equal(developerRole({ ...row, developer: "bob" }), "Dev receives");
  assert.equal(developerRole({ ...row, beneficiary: "alice" }), "Dev created and receives");
  assert.equal(developerRole({ ...row, developer: null }), null);
});

test("a drained continuous schedule wakes when the next atom accrues", () => {
  const continuous = { ...row, terms: { kind: "linear" as const, start_ms: "0", period_ms: "1", periods: "10000", cliff_ms: "0" } };
  assert.equal(nextRelease(continuous, 1500n), 1600n);
  assert.equal(payable(continuous, "bob", 1600n), true);
  assert.equal(nextRelease(continuous, 1600n), 10000n);
});

test("list timing distinguishes elapsed time, the next payment and the full term", () => {
  const day = 86400000n;
  const stepped = { ...row, released: "0", terms: { ...row.terms, kind: "linear" as const, start_ms: "0", cliff_ms: "0", period_ms: String(day * 7n), periods: "9" } };
  const now = day * 15n;
  assert.equal(timing(stepped, now), "in 6 days");
  assert.equal(duration(day * 90n, false), "in 3 months");
  assert.equal(duration(day * 48n), "48d");
  assert.equal(duration(30_000n, false), "in <1 min");
  assert.equal(timeline(stepped, now)?.term?.elapsed, now);
  assert.equal(timeline(stepped, now)?.remaining, day * 48n);
  assert.equal(timeline(stepped, now)?.term?.total, day * 63n);
  const dated = { ...row, terms: { kind: "checkpoints" as const, checkpoints: [{ timestamp_ms: String(day * 20n), cumulative_amount: "100" }] } };
  assert.equal(timeline(dated, now)?.term, null);
  assert.equal(timeline({ ...dated, created_timestamp_ms: "0" }, now)?.term?.elapsed, now);
});

test("cancel rights and actual cancellation are distinct filters, combinable with DEV", () => {
  const risk = { ...row, refund_recipient: row.creator };
  const canceled = { ...risk, status: "canceled" as const, refunded: "85" };
  assert.equal(matchesScope(risk, "Cancelable", true, 3000n), true);
  assert.equal(matchesScope(canceled, "Cancelable", false, 3000n), false);
  assert.equal(matchesScope(canceled, "Canceled", true, 3000n), true);
  assert.equal(matchesScope(canceled, "Next 7d", false, 3000n), false);
  assert.equal(matchesScope(row, "Next 7d", true, 3000n), true);
  assert.equal(matchesScope({ ...row, developer: null }, "All", true, 3000n), false);
  assert.equal(matchesScope(row, "Irrevocable", true, 3000n), true);
  assert.equal(matchesScope({ ...row, status: "closed" }, "Irrevocable", true, 3000n), false);
});

test("a claimable continuous stream with a sparse next atom is not an upcoming weekly payout", () => {
  const day = 86_400_000n;
  const stream = { ...row, total: "2", released: "0", terms: { kind: "linear" as const, period_ms: "1", periods: String(60n * day), cliff_ms: "0", start_ms: "0" } };
  assert.equal(payable(stream, "bob", 31n * day), true);
  assert.equal(matchesScope(stream, "Next 7d", false, 31n * day), false);
  assert.equal(matchesScope(stream, "Next 7d", false, 53n * day), true);
  assert.equal(timing(stream, 31n * day), "in 1 month");
  assert.equal(duration(90n * day - 1n, false), "in 3 months");
  assert.equal(duration(7n * day - 30_000n, false), "in 1 week");
});

test("holder locks belong to current recipients with positive unvested funds", () => {
  const canceled = { ...row, beneficiary: "dave", status: "canceled" as const, refunded: "85" };
  assert.deepEqual([...lockedRecipients([row, row, canceled], 3000n)], ["bob"]);
  assert.equal(lockedRecipients([row], 10000n).size, 0, "claim-ready alone is not locked");
  assert.equal(lockedRecipients([row], 2000n).size, 0, "timing conflict is not proof");
});

test("the dev's vested coins are only what it receives itself and has not claimed", () => {
  const own = { ...row, beneficiary: "alice" };
  assert.deepEqual(devVested([own, row], 3000n), { amount: 85n, decimals: 9 }, "70 locked and 15 ready, without what it gives to bob");
  assert.deepEqual(devVested([own, own], 10000n), { amount: 170n, decimals: 9 }, "ready coins still wait to be claimed");
  assert.deepEqual(devVested([{ ...own, creator: "carol" }], 3000n, "alice"), { amount: 85n, decimals: 9 }, "whoever made it");
  assert.equal(devVested([own], 3000n, "bob"), null, "the last dev's vesting is not the new dev's");
  assert.equal(devVested([row], 3000n), null, "a vesting the dev only made is another wallet's");
  assert.equal(devVested([{ ...own, developer: null }], 3000n), null, "no known dev");
  assert.equal(devVested([{ ...own, status: "canceled", refunded: "85" }, { ...own, released: "100" }], 10000n), null);
  assert.equal(devVested([own], 2000n), null, "a claim ahead of this clock is no amount");
  assert.equal(devVested([], 0n), null);
});

test("each preview represents its own active lock even when several share a coin", () => {
  const single = { ...row, released: "0", schedule_id: "third", coin_type: "other", terms: { kind: "checkpoints" as const,
    checkpoints: [{ timestamp_ms: "6000", cumulative_amount: "100" }] } };
  const coins = lockedSchedules([{ ...row, status: "closed", schedule_id: "old", released: "100" }, row, { ...row, schedule_id: "second" }, single,
    { ...row, status: "canceled", refunded: "85" }], 3000n);
  assert.deepEqual(coins.map(item => [item.row.schedule_id, item.locked]), [["id", 70n], ["second", 70n], ["third", 100n]]);
  assert.match(coins[2]!.path!, /H71V32H74V2$/);
  assert.deepEqual(lockedSchedules([row, single], 10000n), []);
  assert.deepEqual(lockedSchedules([row], 2000n), []);
  assert.equal(releaseDate(1796083200000n, 1796083100000n), "1 Dec");
  assert.equal(releaseDate(1796083200000n, 0n), "1 Dec ’26");
});
