import assert from "node:assert/strict";
import test from "node:test";
import type { ModuleTransaction, ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import type { SocialAccountWalletLister } from "@blast/server/modules/social/accounts/me-route.ts";
import { createTraderPnlRefresher, dueQueues, type ListableRow, TRADER_PNL_NO_HISTORY_RECHECK_MS, TRADER_PNL_OVER_LIMIT_RETRY_MS,
  TRADER_PNL_QUIET_READS, TRADER_PNL_RETRY_MS, walletsDigest } from "@blast/server/modules/social/home/trader-pnl.ts";

const NOW = 10 * TRADER_PNL_NO_HISTORY_RECHECK_MS;
const digest = walletsDigest(["0xb", "0xa"]);

function row(account_id: string, state: ListableRow["state"], attemptedAgoMs: number | null, wallets_digest: string | null = digest): ListableRow {
  return { account_id, state, wallets_digest: state === null ? null : wallets_digest, attempted_ms: attemptedAgoMs === null ? null : String(NOW - attemptedAgoMs), current_digest: digest };
}

test("the refresher's queues: recent activity first, then new accounts, then changed wallets; the rest by staleness", () => {
  const rows = new Map([
    row("changed", "ranked", TRADER_PNL_RETRY_MS, walletsDigest(["0xa"])),
    row("new", null, null),
    row("recent", "ranked", 1_000),
    row("retrying", "pending", TRADER_PNL_RETRY_MS - 1, ""),
    row("older", "ranked", 50_000),
    row("oldest", "ranked", 90_000),
    row("quiet", "no_history", TRADER_PNL_NO_HISTORY_RECHECK_MS - 1),
    row("recheck", "no_history", TRADER_PNL_NO_HISTORY_RECHECK_MS),
  ].map((entry) => [entry.account_id, entry]));
  const { priority, staleIds } = dueQueues(rows, new Set(["recent"]), NOW);
  assert.deepEqual(priority, ["recent", "new", "changed"]);
  // A failed attempt waits out its retry, but is still refreshed by staleness; no history waits hours.
  assert.deepEqual(staleIds, ["recheck", "retrying", "oldest", "older"]);
});

test("a wallets digest ignores order and repeats, as the SQL digest does", () => {
  assert.equal(walletsDigest(["0xa", "0xb", "0xa"]), digest);
  assert.notEqual(walletsDigest(["0xa"]), digest);
});

test("heavy reads wait before either queue prices them again: a long history minutes, one over every bound an hour", () => {
  const rows = new Map([
    row("long", "ranked", TRADER_PNL_RETRY_MS - 1), row("huge", "ranked", TRADER_PNL_RETRY_MS), row("light", "ranked", 1_000),
    row("huge-quiet", "ranked", TRADER_PNL_OVER_LIMIT_RETRY_MS - 1), row("huge-due", "ranked", TRADER_PNL_OVER_LIMIT_RETRY_MS),
  ].map((entry) => [entry.account_id, entry]));
  const waits = new Map([["long", TRADER_PNL_RETRY_MS], ["huge", TRADER_PNL_OVER_LIMIT_RETRY_MS],
    ["huge-quiet", TRADER_PNL_OVER_LIMIT_RETRY_MS], ["huge-due", TRADER_PNL_OVER_LIMIT_RETRY_MS]]);
  const { priority, staleIds } = dueQueues(rows, new Set(["long", "huge", "light"]), NOW, waits);
  assert.deepEqual(priority, ["light"]);
  // Waiting rows keep their figures and sit out the staleness pass too, until their wait has passed.
  assert.deepEqual(staleIds, ["huge-due"]);
});

/** A refresher whose every history read fails: what it tried is what it chose to read. */
function failingRefresher(listable: readonly ListableRow[], active: readonly string[] = [], now = () => NOW) {
  const writes: (readonly unknown[])[] = [];
  const replica = { read: async (sql: string) => {
    if (sql.includes("chain_read_v1.activity")) return { rows: active.map((account_id) => ({ account_id })) };
    throw new Error("canceling statement due to statement timeout");
  } } as unknown as ReadableDatabase;
  const primary = { read: async () => ({ rows: listable }) } as unknown as ReadableDatabase;
  const tx = { write: async (_table: string, _sql: string, values: readonly unknown[]) => {
    writes.push(values);
    return { rows: [{ state: "ranked" }] };
  } } as unknown as ModuleTransaction<"social">;
  const wallets = { wallets: async () => [{ address: "0xa" }] } as unknown as SocialAccountWalletLister;
  const refresher = createTraderPnlRefresher({ replica: () => replica, primary: () => primary, write: (run) => run(tx), wallets, now });
  return { refresher, attempted: () => writes.map((values) => values[0]) };
}

test("a read that throws records an attempt for its accounts, so the next tick moves past them", async () => {
  const accounts = ["00000000-0000-4000-8000-000000000001", "00000000-0000-4000-8000-000000000002"];
  let now = NOW;
  const { refresher, attempted } = failingRefresher(accounts.map((account) => row(account, "ranked", NOW)), [], () => now);
  const tick = await refresher.tick();
  assert.deepEqual([tick.failed, tick.kept, tick.ranked], [2, 2, 0]);
  assert.deepEqual(attempted(), accounts, "each account's attempt is written");
  now += 30_000;
  assert.equal((await refresher.tick()).histories_kept, 2);
});

test("due reads take turns, the longest due first, and a process that had no turn for a while starts over", async () => {
  // Twice as many accounts as one tick reads, and every read fails: each is due again two minutes later.
  const accounts = Array.from({ length: 2 * TRADER_PNL_QUIET_READS }, (_, index) => row(`account-${String(index).padStart(3, "0")}`, "ranked", NOW - index));
  let now = NOW;
  const { refresher, attempted } = failingRefresher(accounts, [], () => now);
  for (let tick = 0; tick < 2; tick += 1, now += 30_000) await refresher.tick();
  assert.equal(new Set(attempted()).size, accounts.length, "nobody comes twice before everybody came once");
  const { stale_left } = await refresher.tick();
  assert.equal(stale_left, 0, "all wait");
  now += 60 * 60_000;
  assert.equal((await refresher.tick()).histories_kept, TRADER_PNL_QUIET_READS, "what was kept before the gap is gone");
});

test("after a restart the known accounts are read a few a tick, and one that just traded is never held back", async () => {
  const known = Array.from({ length: TRADER_PNL_QUIET_READS + 30 }, (_, index) => row(`known-${String(index).padStart(3, "0")}`, "ranked", NOW - index));
  const traded = known.at(-1)!.account_id;
  const { refresher, attempted } = failingRefresher([...known, row("new", null, null)], [traded]);
  const tick = await refresher.tick();
  assert.deepEqual([tick.failed, tick.stale_left], [TRADER_PNL_QUIET_READS + 2, 29]);
  assert.deepEqual(attempted().slice(0, 2), [traded, "new"]);
});
