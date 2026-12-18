import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { QueryResultRow } from "pg";
import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import {
  ACCOUNT_PNL_RANK_PROBE_MS,
  ACCOUNT_PNL_RANK_STALE_MS,
  accountPnlRankAvailable,
  accountPnlRankReadFailed,
  isAccountPnlRankUnavailable,
  resetAccountPnlRankProbe,
} from "./account-pnl-rank.ts";

type Views = { rank: "missing" | "denied" | "ok"; wallets: "missing" | "denied" | "ok"; listed: number; asOfMs: number | null };

/** A database that answers the probe from `views`, counting each statement. */
function database(views: Views) {
  const reads: string[] = [];
  const db: ReadableDatabase = {
    async read<Row extends QueryResultRow>(sql: string) {
      let rows: QueryResultRow[];
      if (sql.includes("to_regclass")) {
        reads.push("probe");
        rows = [{ rank_exists: views.rank !== "missing", rank_readable: views.rank === "ok", wallets_exists: views.wallets !== "missing", wallets_readable: views.wallets === "ok" }];
      } else if (sql.includes("FROM chain_read_v1.account_pnl_rank r")) {
        reads.push("filled");
        rows = [{ listed: views.listed, as_of_ms: views.asOfMs === null ? null : String(views.asOfMs) }];
      } else throw new Error(`Unexpected query: ${sql}`);
      return { rows: rows as Row[], rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    },
  };
  return { db, reads };
}

function captureMetrics(t: TestContext) {
  const info: string[] = [];
  const warn: string[] = [];
  const previous = process.env.MISSION_CONTROL_METRICS;
  process.env.MISSION_CONTROL_METRICS = "on";
  t.after(() => { process.env.MISSION_CONTROL_METRICS = previous; });
  t.mock.method(console, "info", (line: string) => { info.push(String(line)); });
  t.mock.method(console, "warn", (line: string) => { warn.push(String(line)); });
  const fields = (lines: string[]) => lines.map((line) => JSON.parse(line) as Record<string, unknown>)
    .filter((line) => line.metric === "social.account_pnl_rank")
    .map(({ surface, outcome, reason, age_ms }) => ({ surface, outcome, reason, age_ms }));
  return { metrics: () => fields(info), warnings: () => fields(warn) };
}

test("the probe names no relation, so it parses while the views are absent; the filled read names only the published view", () => {
  // The views are published (`CHAIN_READ_VIEWS`), so a statement naming them passes the gate.
  assertChainReadThroughViews("SELECT r.entity FROM chain_read_v1.account_pnl_rank r JOIN chain_read_v1.account_pnl_rank_wallets w ON w.entity = r.entity");
});

test("one probe per period per process, shared by both surfaces and by concurrent callers; never sticky", async (t) => {
  resetAccountPnlRankProbe();
  t.after(resetAccountPnlRankProbe);
  const views: Views = { rank: "ok", wallets: "ok", listed: 3, asOfMs: 1_000 };
  const { db, reads } = database(views);
  const [a, b] = await Promise.all([accountPnlRankAvailable(db, "board", 1_000), accountPnlRankAvailable(db, "smart_money", 1_000)]);
  assert.deepEqual([a, b, reads], [null, null, ["probe", "filled"]]);
  assert.equal(await accountPnlRankAvailable(db, "board", 1_000 + ACCOUNT_PNL_RANK_PROBE_MS - 1), null);
  assert.equal(reads.length, 2);
  // An infra rollback drops the views: the next probe answers so, and a later one comes back.
  views.rank = "missing";
  assert.equal(await accountPnlRankAvailable(db, "board", 1_000 + ACCOUNT_PNL_RANK_PROBE_MS), "view_missing");
  assert.equal(await accountPnlRankAvailable(db, "smart_money", 1_000 + ACCOUNT_PNL_RANK_PROBE_MS), "view_missing");
  views.rank = "ok";
  assert.equal(await accountPnlRankAvailable(db, "board", 1_000 + 2 * ACCOUNT_PNL_RANK_PROBE_MS), null);
  assert.deepEqual(reads, ["probe", "filled", "probe", "probe", "filled"]);
});

test("each surface needs its own views: the board a filled ranking, Smart Money the wallets view as well", async (t) => {
  t.after(resetAccountPnlRankProbe);
  const cases: readonly [Views, unknown, unknown][] = [
    [{ rank: "missing", wallets: "missing", listed: 0, asOfMs: null }, "view_missing", "view_missing"],
    [{ rank: "denied", wallets: "ok", listed: 0, asOfMs: null }, "no_privilege", "no_privilege"],
    [{ rank: "ok", wallets: "missing", listed: 2, asOfMs: 5 }, null, "view_missing"],
    [{ rank: "ok", wallets: "denied", listed: 2, asOfMs: 5 }, null, "no_privilege"],
    [{ rank: "ok", wallets: "ok", listed: 0, asOfMs: 5 }, "empty", null],
  ];
  for (const [views, board, smartMoney] of cases) {
    resetAccountPnlRankProbe();
    const { db } = database(views);
    assert.deepEqual([await accountPnlRankAvailable(db, "board", 10), await accountPnlRankAvailable(db, "smart_money", 10)], [board, smartMoney], JSON.stringify(views));
  }
});

test("a read that finds the views unavailable keeps both surfaces off them until the next probe; other errors are not that", async (t) => {
  resetAccountPnlRankProbe();
  t.after(resetAccountPnlRankProbe);
  for (const code of ["42P01", "3F000", "42501", "42703"]) assert.ok(isAccountPnlRankUnavailable(Object.assign(new Error("x"), { code })), code);
  for (const error of [Object.assign(new Error("x"), { code: "57014" }), new Error("x"), null, "42P01"]) assert.equal(isAccountPnlRankUnavailable(error), false);
  const { db, reads } = database({ rank: "ok", wallets: "ok", listed: 1, asOfMs: 0 });
  assert.equal(await accountPnlRankAvailable(db, "board", 0), null);
  accountPnlRankReadFailed("board", Object.assign(new Error("column"), { code: "42703" }), 10);
  assert.equal(await accountPnlRankAvailable(db, "board", 10 + ACCOUNT_PNL_RANK_PROBE_MS - 1), "read_failed");
  assert.equal(await accountPnlRankAvailable(db, "smart_money", 10), "read_failed");
  assert.equal(reads.length, 2);
  assert.equal(await accountPnlRankAvailable(db, "board", 10 + ACCOUNT_PNL_RANK_PROBE_MS), null);
});

test("social.account_pnl_rank: once per surface per probe, with the ranking's age; past five minutes also a stale warning, still served", async (t) => {
  resetAccountPnlRankProbe();
  t.after(resetAccountPnlRankProbe);
  const { metrics, warnings } = captureMetrics(t);
  const views: Views = { rank: "ok", wallets: "missing", listed: 1, asOfMs: 100_000 };
  const { db } = database(views);
  for (let i = 0; i < 3; i += 1) {
    await accountPnlRankAvailable(db, "board", 160_000);
    await accountPnlRankAvailable(db, "smart_money", 160_000);
  }
  assert.deepEqual(metrics(), [
    { surface: "board", outcome: "infra", reason: undefined, age_ms: 60_000 },
    { surface: "smart_money", outcome: "fallback", reason: "view_missing", age_ms: 60_000 },
  ]);
  assert.deepEqual(warnings(), []);
  const late = 100_000 + ACCOUNT_PNL_RANK_STALE_MS + 1;
  assert.equal(await accountPnlRankAvailable(db, "board", late), null);
  assert.deepEqual(metrics().slice(2), [
    { surface: "board", outcome: "infra", reason: undefined, age_ms: ACCOUNT_PNL_RANK_STALE_MS + 1 },
    { surface: "board", outcome: "stale", reason: undefined, age_ms: ACCOUNT_PNL_RANK_STALE_MS + 1 },
  ]);
  assert.deepEqual(warnings(), [{ surface: "board", outcome: "stale", reason: undefined, age_ms: ACCOUNT_PNL_RANK_STALE_MS + 1 }]);
  // Exactly five minutes is not stale yet.
  resetAccountPnlRankProbe();
  await accountPnlRankAvailable(db, "board", 100_000 + ACCOUNT_PNL_RANK_STALE_MS);
  assert.equal(warnings().length, 1);
});
