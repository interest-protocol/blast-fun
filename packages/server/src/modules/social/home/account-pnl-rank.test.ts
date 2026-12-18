import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { QueryResultRow } from "pg";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import {
  ACCOUNT_PNL_RANK_PARTIAL_MS,
  ACCOUNT_PNL_RANK_PROBE_MS,
  ACCOUNT_PNL_RANK_STALE_MS,
  accountPnlRankReadFailed,
  boardInfraFallback,
  isAccountPnlRankFailure,
  resetAccountPnlRankProbe,
  SMART_MONEY_COLUMNS,
  smartMoneyInfraRead,
  smartMoneyLabelFailed,
  SmartMoneyStampUnusable,
} from "./account-pnl-rank.ts";

type View = "missing" | "denied" | "ok";
type Views = {
  rank: View;
  wallets: View;
  /** Both views carry the label columns. */
  label: boolean;
  /** Accounts the board would show, accounts the stored ranking has, and how many of those infra has no row for. */
  shown: number;
  stored: number;
  missing: number;
  /** Both views have a row. */
  filled: boolean;
  asOfMs: number | null;
  /** The read past the catalog fails with this. */
  fails?: Error;
  /** The catalog read waits for this. */
  gate?: Promise<void>;
};

const PERIOD = ACCOUNT_PNL_RANK_PROBE_MS;
const sqlState = (code: string) => Object.assign(new Error("database"), { code });

/** A database that answers the probes from `views`, naming each statement it ran. */
function database(given: Partial<Views> = {}) {
  const views: Views = { rank: "ok", wallets: "ok", label: true, shown: 3, stored: 3, missing: 0, filled: true, asOfMs: 0, ...given };
  const reads: string[] = [];
  const texts: string[] = [];
  const answer = async (sql: string): Promise<QueryResultRow> => {
    texts.push(sql);
    if (sql.includes("to_regclass")) {
      reads.push("catalog");
      await views.gate;
      return { rank_exists: views.rank !== "missing", rank_readable: views.rank === "ok", wallets_exists: views.wallets !== "missing", wallets_readable: views.wallets === "ok", label_columns: views.label };
    }
    const as_of_ms = views.asOfMs === null ? null : String(views.asOfMs);
    const kind = sql.includes("AS coverage") ? "coverage" : "filled";
    reads.push(kind);
    if (views.fails) throw views.fails;
    return kind === "coverage" ? { shown: views.shown, stored: views.stored, missing: views.missing, as_of_ms } : { filled: views.filled, as_of_ms };
  };
  const db: ReadableDatabase = {
    async read<Row extends QueryResultRow>(sql: string) {
      return { rows: [await answer(sql)] as Row[], rowCount: 1, command: "SELECT", oid: 0, fields: [] };
    },
  };
  return { db, reads, texts, views };
}

function captureMetrics(t: TestContext) {
  const info: string[] = [];
  const warn: string[] = [];
  const previous = process.env.MISSION_CONTROL_METRICS;
  process.env.MISSION_CONTROL_METRICS = "on";
  t.after(() => {
    if (previous === undefined) delete process.env.MISSION_CONTROL_METRICS;
    else process.env.MISSION_CONTROL_METRICS = previous;
  });
  t.mock.method(console, "info", (line: string) => { info.push(String(line)); });
  t.mock.method(console, "warn", (line: string) => { warn.push(String(line)); });
  /** Only the fields a line carries, so a test says exactly which are there. */
  const fields = (lines: string[]) => lines.map((line) => JSON.parse(line) as Record<string, unknown>)
    .filter((line) => line.metric === "social.account_pnl_rank")
    .map((line) => Object.fromEntries(Object.entries(line).filter(([key]) => ["surface", "outcome", "reason", "cause", "missing", "age_ms"].includes(key))));
  return { metrics: () => fields(info), warnings: () => fields(warn) };
}

function fresh(t: TestContext): void {
  resetAccountPnlRankProbe();
  t.after(resetAccountPnlRankProbe);
}

test("each surface probes once per period per process, shared by concurrent callers, and never sticks to an answer", async (t) => {
  fresh(t);
  const { db, reads, views } = database();
  assert.deepEqual(await Promise.all([boardInfraFallback(db, 1_000), boardInfraFallback(db, 1_000)]), [null, null]);
  assert.deepEqual(reads, ["catalog", "coverage"]);
  assert.deepEqual(await Promise.all([smartMoneyInfraRead(db, db, 1_000), smartMoneyInfraRead(db, db, 1_000)]), ["label", "label"]);
  assert.deepEqual(reads.splice(0), ["catalog", "coverage", "catalog", "filled"]);
  assert.equal(await boardInfraFallback(db, 1_000 + PERIOD - 1), null);
  assert.deepEqual(reads, []);
  // An infra rollback drops the views: the next probes answer so, naming neither view, and later ones come back.
  views.rank = "missing";
  assert.equal(await boardInfraFallback(db, 1_000 + PERIOD), "view_missing");
  assert.equal(await smartMoneyInfraRead(db, db, 1_000 + PERIOD), null);
  assert.deepEqual(reads, ["catalog", "catalog"]);
  views.rank = "ok";
  assert.equal(await boardInfraFallback(db, 1_000 + 2 * PERIOD), null);
});

test("each surface needs its own views, filled: the board an account with a figure, Smart Money a row in each view", async (t) => {
  fresh(t);
  const { metrics } = captureMetrics(t);
  const cases: readonly [Partial<Views>, string | null, string | null][] = [
    [{ rank: "missing", wallets: "missing" }, "view_missing", "view_missing"],
    [{ rank: "denied" }, "no_privilege", "no_privilege"],
    [{ wallets: "missing" }, null, "view_missing"],
    [{ wallets: "denied" }, null, "no_privilege"],
    [{ shown: 0 }, "empty", null],
    [{ filled: false }, null, "empty"],
  ];
  for (const [given, board, smartMoney] of cases) {
    resetAccountPnlRankProbe();
    const { db } = database(given);
    assert.equal(await boardInfraFallback(db, 10), board, JSON.stringify(given));
    assert.equal(await smartMoneyInfraRead(db, db, 10), smartMoney ? null : "label", JSON.stringify(given));
    assert.equal(metrics().at(-1)!.reason, smartMoney ?? undefined, JSON.stringify(given));
  }
});

test("Smart Money needs both roles: a replica without the grant, the rows or the label columns decides for the surface", async (t) => {
  fresh(t);
  const { metrics } = captureMetrics(t);
  const primary = database();
  const on = async (given: Partial<Views>) => {
    resetAccountPnlRankProbe();
    return smartMoneyInfraRead(primary.db, database(given).db, 0);
  };
  assert.equal(await on({ wallets: "denied" }), null);
  assert.equal(metrics().at(-1)!.reason, "no_privilege");
  assert.equal(await on({ filled: false }), null);
  assert.equal(metrics().at(-1)!.reason, "empty");
  assert.equal(await on({ label: false }), "rank");
  assert.equal(metrics().at(-1)!.reason, "rule_columns_missing");
  assert.equal(await on({}), "label");
  // The board reads on the primary alone.
  assert.equal(await boardInfraFallback(primary.db, 0), null);
});

test("nobody is dropped from the board: past the floor it leaves infra at once and returns only when none is missing", async (t) => {
  fresh(t);
  const { metrics } = captureMetrics(t);
  const { db, views } = database({ shown: 3, stored: 9, missing: 6 });
  assert.equal(await boardInfraFallback(db, 0), "partial");
  assert.deepEqual(metrics(), [{ surface: "board", outcome: "fallback", reason: "partial", missing: 6, age_ms: 0 }]);
  // Fewer than the floor now, but the board does not flip back while anyone is missing.
  views.missing = 1;
  assert.equal(await boardInfraFallback(db, PERIOD), "partial");
  views.missing = 0;
  assert.equal(await boardInfraFallback(db, 2 * PERIOD), null);
  assert.deepEqual(metrics().at(-1), { surface: "board", outcome: "infra", missing: 0, age_ms: 2 * PERIOD });
  // The floor is 5, or 1% of the stored accounts when that is more.
  for (const [stored, missing, answer] of [[100, 5, null], [100, 6, "partial"], [5_000, 50, null], [5_000, 51, "partial"]] as const) {
    resetAccountPnlRankProbe();
    Object.assign(views, { stored, missing });
    assert.equal(await boardInfraFallback(db, 0), answer, `${missing} of ${stored}`);
  }
});

test("a few missing accounts are tolerated for two minutes of probes, the lag of a new account; a probe that finds none starts over", async (t) => {
  fresh(t);
  const { metrics } = captureMetrics(t);
  const { db, views } = database({ missing: 2 });
  for (let at = 0; at < ACCOUNT_PNL_RANK_PARTIAL_MS; at += PERIOD) assert.equal(await boardInfraFallback(db, at), null, `${at}`);
  assert.deepEqual(metrics().map(({ outcome, missing }) => [outcome, missing]), Array.from({ length: 4 }, () => ["infra", 2]));
  assert.equal(await boardInfraFallback(db, ACCOUNT_PNL_RANK_PARTIAL_MS), "partial");
  assert.equal(await boardInfraFallback(db, ACCOUNT_PNL_RANK_PARTIAL_MS + PERIOD), "partial");
  let at = ACCOUNT_PNL_RANK_PARTIAL_MS + 2 * PERIOD;
  views.missing = 0;
  assert.equal(await boardInfraFallback(db, at), null);
  views.missing = 1;
  at += PERIOD;
  assert.equal(await boardInfraFallback(db, at), null);
  assert.equal(await boardInfraFallback(db, at + ACCOUNT_PNL_RANK_PARTIAL_MS - 1), null);
  assert.equal(await boardInfraFallback(db, at + ACCOUNT_PNL_RANK_PARTIAL_MS + PERIOD), "partial");
});

test("any failure but a published refusal falls back, named by the wrapped database error's code", async (t) => {
  fresh(t);
  const { metrics } = captureMetrics(t);
  for (const error of [sqlState("57014"), sqlState("42883"), sqlState("42804"), new TypeError("null figure"), new Error("x"), null]) assert.equal(isAccountPnlRankFailure(error), true);
  assert.equal(isAccountPnlRankFailure(new SocialRouteError("service_unavailable")), false);
  const { db } = database();
  for (const [error, reason, cause] of [
    [new Error("query failed", { cause: sqlState("42P01") }), "view_missing", "42P01"],
    [sqlState("3F000"), "view_missing", "3F000"],
    [new Error("query failed", { cause: sqlState("42501") }), "no_privilege", "42501"],
    [sqlState("42703"), "read_failed", "42703"],
    [sqlState("57014"), "read_failed", "57014"],
    [new TypeError("null figure"), "read_failed", "TypeError"],
  ] as const) {
    accountPnlRankReadFailed("board", error, 10);
    assert.deepEqual(metrics().at(-1), { surface: "board", outcome: "fallback", reason, cause });
    assert.equal(await boardInfraFallback(db, 10 + PERIOD - 1), reason);
  }
});

test("a failed read takes only its own surface off the ranking, until its next probe", async (t) => {
  fresh(t);
  const { db, reads } = database();
  assert.equal(await boardInfraFallback(db, 0), null);
  assert.equal(await smartMoneyInfraRead(db, db, 0), "label");
  reads.length = 0;
  accountPnlRankReadFailed("smart_money", sqlState("42501"), 10);
  assert.equal(await smartMoneyInfraRead(db, db, 10 + PERIOD - 1), null);
  assert.equal(await boardInfraFallback(db, 20), null);
  assert.deepEqual(reads, []);
  assert.equal(await smartMoneyInfraRead(db, db, 10 + PERIOD), "label");
});

test("a probe that fails is an answer: the surface is off infra for one period, one attempt per period", async (t) => {
  fresh(t);
  const { db, reads, views } = database({ fails: sqlState("42883") });
  assert.equal(await boardInfraFallback(db, 0), "read_failed");
  assert.equal(await boardInfraFallback(db, PERIOD - 1), "read_failed");
  assert.deepEqual(reads, ["catalog", "coverage"]);
  assert.equal(await smartMoneyInfraRead(db, db, 0), null);
  assert.equal(await smartMoneyInfraRead(db, db, PERIOD - 1), null);
  assert.equal(reads.length, 4);
  views.fails = undefined;
  assert.equal(await boardInfraFallback(db, PERIOD), null);
});

test("a read that fails while a probe is in flight outlives that probe's answer", async (t) => {
  fresh(t);
  let open!: () => void;
  const { db, views } = database();
  assert.equal(await boardInfraFallback(db, 0), null);
  views.gate = new Promise((resolve) => { open = resolve; });
  const pending = boardInfraFallback(db, PERIOD);
  accountPnlRankReadFailed("board", sqlState("42P01"), PERIOD + 1);
  open();
  assert.equal(await pending, "view_missing");
  assert.equal(await boardInfraFallback(db, PERIOD + 2), "view_missing");
});

test("social.account_pnl_rank: once per surface per probe, with the ranking's age; past five minutes also a stale warning, still served", async (t) => {
  fresh(t);
  const { metrics, warnings } = captureMetrics(t);
  const { db } = database({ asOfMs: 100_000 });
  for (let i = 0; i < 3; i += 1) {
    await boardInfraFallback(db, 160_000);
    await smartMoneyInfraRead(db, db, 160_000);
  }
  assert.deepEqual(metrics(), [
    { surface: "board", outcome: "infra", missing: 0, age_ms: 60_000 },
    { surface: "smart_money", outcome: "infra", age_ms: 60_000 },
  ]);
  assert.deepEqual(warnings(), []);
  const age_ms = ACCOUNT_PNL_RANK_STALE_MS + 1;
  assert.equal(await boardInfraFallback(db, 100_000 + age_ms), null);
  assert.deepEqual(metrics().slice(2), [{ surface: "board", outcome: "infra", missing: 0, age_ms }, { surface: "board", outcome: "stale", age_ms }]);
  assert.deepEqual(warnings(), [{ surface: "board", outcome: "stale", age_ms }]);
  // Exactly five minutes is not stale yet.
  resetAccountPnlRankProbe();
  await boardInfraFallback(db, 100_000 + ACCOUNT_PNL_RANK_STALE_MS);
  assert.equal(warnings().length, 1);
});

test("Smart Money reads blast-infra's label while it can, else our copy of its rule, still on the ranking, with the reason", async (t) => {
  fresh(t);
  const { metrics } = captureMetrics(t);
  const { db, texts, views } = database();
  assert.equal(await smartMoneyInfraRead(db, db, 0), "label");
  // The probe looks for every label column by the one set of names.
  for (const column of Object.values(SMART_MONEY_COLUMNS)) assert.ok(texts[0]!.includes(`'${column}'`), column);
  for (const [error, reason, cause] of [
    [new Error("query failed", { cause: sqlState("42703") }), "rule_columns_missing", "42703"],
    [new SmartMoneyStampUnusable(), "rule_stamp_unusable", "SmartMoneyStampUnusable"],
    [sqlState("57014"), "label_read_failed", "57014"],
  ] as const) {
    smartMoneyLabelFailed(error, 10);
    assert.deepEqual(metrics().at(-1), { surface: "smart_money", outcome: "infra", reason, cause, age_ms: 10 });
    assert.equal(await smartMoneyInfraRead(db, db, 10 + PERIOD - 1), "rank");
  }
  assert.equal(await smartMoneyInfraRead(db, db, 10 + PERIOD), "label");
  // Columns absent (the earlier draft): our rule, reported once per probe.
  views.label = false;
  resetAccountPnlRankProbe();
  const before = metrics().length;
  for (let i = 0; i < 2; i += 1) assert.equal(await smartMoneyInfraRead(db, db, 0), "rank");
  assert.deepEqual(metrics().slice(before), [{ surface: "smart_money", outcome: "infra", reason: "rule_columns_missing", age_ms: 0 }]);
});
