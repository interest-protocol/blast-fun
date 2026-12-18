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
} from "./account-pnl-rank.ts";

type View = "missing" | "denied" | "ok";
type Views = {
  rank: View;
  wallets: View;
  /** Both views carry the label columns. */
  label: boolean;
  /** What the label columns hold, over one rule on every row; and why only they cannot be read. */
  stamp?: Partial<Record<keyof typeof STAMP, number | string | null>>;
  stampFails?: Error;
  /** Accounts the board would show, accounts the stored ranking has, and those of them infra has no row for. */
  shown: number;
  stored: number;
  missing: readonly string[];
  /** Both views have a row. */
  filled: boolean;
  asOfMs: number | null;
  /** The read past the catalog fails with this. */
  fails?: Error;
  /** The catalog read waits for this. */
  gate?: Promise<void>;
};

const PERIOD = ACCOUNT_PNL_RANK_PROBE_MS;
const STAMP = { rows: 3, bases: 3, cutoffs: 3, basis: "realized", other_basis: "realized", cutoff: "10", other_cutoff: "10" };
const LABEL = { source: "label", rule: { basis: "realized", cutoff: 10 } };
const RANK = { source: "rank" };
/** `count` account ids, the same ones for the same `from`. */
const accounts = (count: number, from = 0) => Array.from({ length: count }, (_, i) => `account-${from + i}`);
const sqlState = (code: string) => Object.assign(new Error("database"), { code });

/** A probe started by the last call has answered (the fake database answers within a turn). */
const settled = () => new Promise<void>((resolve) => { setImmediate(resolve); });
/** The answer once the probe due by then has replaced the last one. */
async function refreshed<Answer>(ask: () => Promise<Answer>): Promise<Answer> {
  await ask();
  await settled();
  return ask();
}

/** A database that answers the probes from `views`, naming each statement it ran. */
function database(given: Partial<Views> = {}) {
  const views: Views = { rank: "ok", wallets: "ok", label: true, shown: 3, stored: 3, missing: [], filled: true, asOfMs: 0, ...given };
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
    if (sql.includes("AS coverage")) {
      reads.push("coverage");
      if (views.fails) throw views.fails;
      return { shown: views.shown, stored: views.stored, missing: views.missing.length, missing_ids: views.missing.slice(0, Math.max(5, Math.ceil(views.stored * 0.01))), as_of_ms };
    }
    const stamped = sql.includes("AS bases");
    reads.push(stamped ? "stamped" : "filled");
    const failure = views.fails ?? (stamped ? views.stampFails : undefined);
    if (failure) throw failure;
    return { filled: views.filled, as_of_ms, ...(stamped && { ...STAMP, ...views.stamp }) };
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
  assert.deepEqual(await Promise.all([smartMoneyInfraRead(db, db, 1_000), smartMoneyInfraRead(db, db, 1_000)]), [LABEL, LABEL]);
  assert.deepEqual(reads.splice(0), ["catalog", "coverage", "catalog", "stamped"]);
  assert.equal(await boardInfraFallback(db, 1_000 + PERIOD - 1), null);
  assert.deepEqual(reads, []);
  // An infra rollback drops the views: the next probes answer so, naming neither view, and later ones come back.
  views.rank = "missing";
  assert.equal(await refreshed(() => boardInfraFallback(db, 1_000 + PERIOD)), "view_missing");
  assert.equal(await refreshed(() => smartMoneyInfraRead(db, db, 1_000 + PERIOD)), null);
  assert.deepEqual(reads, ["catalog", "catalog"]);
  views.rank = "ok";
  assert.equal(await refreshed(() => boardInfraFallback(db, 1_000 + 2 * PERIOD)), null);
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
    assert.deepEqual(await smartMoneyInfraRead(db, db, 10), smartMoney ? null : LABEL, JSON.stringify(given));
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
  assert.deepEqual(await on({ label: false }), RANK);
  assert.equal(metrics().at(-1)!.reason, "rule_columns_missing");
  assert.deepEqual(await on({}), LABEL);
  // The page's tags are the replica's, so its rule is too.
  assert.deepEqual(await on({ stamp: { cutoff: "7", other_cutoff: "7" } }), { source: "label", rule: { basis: "realized", cutoff: 7 } });
  // The board reads on the primary alone.
  assert.equal(await boardInfraFallback(primary.db, 0), null);
});

test("nobody is dropped from the board: past the floor it leaves infra at once and returns only when none is missing", async (t) => {
  fresh(t);
  const { metrics } = captureMetrics(t);
  const { db, views } = database({ shown: 3, stored: 9, missing: accounts(6) });
  assert.equal(await boardInfraFallback(db, 0), "partial");
  assert.deepEqual(metrics(), [{ surface: "board", outcome: "fallback", reason: "partial", missing: 6, age_ms: 0 }]);
  // Fewer than the floor now, but the board does not flip back while anyone is missing.
  views.missing = accounts(1);
  assert.equal(await refreshed(() => boardInfraFallback(db, PERIOD)), "partial");
  assert.equal(metrics().at(-1)!.missing, 1);
  views.missing = [];
  assert.equal(await refreshed(() => boardInfraFallback(db, 2 * PERIOD)), null);
  assert.deepEqual(metrics().at(-1), { surface: "board", outcome: "infra", missing: 0, age_ms: 2 * PERIOD });
  // The floor is 5, or 1% of the stored accounts when that is more.
  for (const [stored, missing, answer] of [[100, 5, null], [100, 6, "partial"], [5_000, 50, null], [5_000, 51, "partial"]] as const) {
    resetAccountPnlRankProbe();
    Object.assign(views, { stored, missing: accounts(missing) });
    assert.equal(await boardInfraFallback(db, 0), answer, `${missing} of ${stored}`);
  }
});

test("one account may be missing for two minutes of probes; when it is back, its time starts over", async (t) => {
  fresh(t);
  const { metrics } = captureMetrics(t);
  const { db, views } = database({ missing: accounts(2) });
  const at = (ms: number) => refreshed(() => boardInfraFallback(db, ms));
  for (let ms = 0; ms < ACCOUNT_PNL_RANK_PARTIAL_MS; ms += PERIOD) assert.equal(await at(ms), null, `${ms}`);
  assert.deepEqual(metrics().map(({ outcome, missing }) => [outcome, missing]), Array.from({ length: 4 }, () => ["infra", 2]));
  assert.equal(await at(ACCOUNT_PNL_RANK_PARTIAL_MS), "partial");
  assert.equal(await at(ACCOUNT_PNL_RANK_PARTIAL_MS + PERIOD), "partial");
  let ms = ACCOUNT_PNL_RANK_PARTIAL_MS + 2 * PERIOD;
  views.missing = [];
  assert.equal(await at(ms), null);
  views.missing = accounts(1);
  for (let probe = 0; probe < 4; probe += 1) assert.equal(await at(ms += PERIOD), null, `${probe}`);
  assert.equal(await at(ms + PERIOD), "partial");
});

test("new accounts that infra ranks within a probe or two never take the board off it, however many follow; one that stays missing does", async (t) => {
  fresh(t);
  captureMetrics(t);
  const { db, views } = database();
  const at = (probe: number) => refreshed(() => boardInfraFallback(db, probe * PERIOD));
  // Every probe for ten minutes finds someone missing, never the same account three times.
  for (let probe = 0; probe < 20; probe += 1) {
    views.missing = [...accounts(1, probe), ...accounts(1, probe + 1)];
    assert.equal(await at(probe), null, `${probe}`);
  }
  for (let probe = 20; probe < 24; probe += 1) {
    views.missing = [...accounts(1, probe), "stuck"];
    assert.equal(await at(probe), null, `${probe}`);
  }
  views.missing = ["stuck", ...accounts(1, 24)];
  assert.equal(await at(24), "partial");
});

test("missing accounts are reported as a count only", async (t) => {
  fresh(t);
  const lines: string[] = [];
  captureMetrics(t);
  for (const method of ["info", "warn", "error", "log"] as const) t.mock.method(console, method, (...args: unknown[]) => { lines.push(args.map(String).join(" ")); });
  const { db } = database({ missing: accounts(2) });
  for (let ms = 0; ms <= ACCOUNT_PNL_RANK_PARTIAL_MS; ms += PERIOD) await refreshed(() => boardInfraFallback(db, ms));
  assert.ok(lines.some((line) => line.includes('"reason":"partial"') && line.includes('"missing":2')));
  assert.doesNotMatch(lines.join("\n"), /account-\d/);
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
  assert.deepEqual(await smartMoneyInfraRead(db, db, 0), LABEL);
  reads.length = 0;
  accountPnlRankReadFailed("smart_money", sqlState("42501"), 10);
  assert.equal(await smartMoneyInfraRead(db, db, 10 + PERIOD - 1), null);
  assert.equal(await boardInfraFallback(db, 20), null);
  assert.deepEqual(reads, []);
  assert.deepEqual(await refreshed(() => smartMoneyInfraRead(db, db, 10 + PERIOD)), LABEL);
});

test("a probe that fails is an answer: the surface is off infra for one period, one attempt per period", async (t) => {
  fresh(t);
  const { db, reads, views } = database({ fails: sqlState("42883") });
  assert.equal(await boardInfraFallback(db, 0), "read_failed");
  assert.equal(await boardInfraFallback(db, PERIOD - 1), "read_failed");
  assert.deepEqual(reads, ["catalog", "coverage"]);
  assert.equal(await smartMoneyInfraRead(db, db, 0), null);
  assert.equal(await smartMoneyInfraRead(db, db, PERIOD - 1), null);
  assert.deepEqual(reads.slice(2), ["catalog", "stamped", "filled"]);
  views.fails = undefined;
  assert.equal(await refreshed(() => boardInfraFallback(db, PERIOD)), null);
});

/** Holds the catalog reads that start from now on, until `open`. */
function hold(views: Views): () => void {
  let open!: () => void;
  views.gate = new Promise((resolve) => { open = resolve; });
  return () => { views.gate = undefined; open(); };
}

test("only the first probe is waited for; a due one runs behind the last answer, shared by everyone who asks meanwhile", async (t) => {
  fresh(t);
  const { db, reads, views } = database();
  assert.equal(await boardInfraFallback(db, 0), null);
  const open = hold(views);
  views.shown = 0;
  reads.length = 0;
  // Each of these would never return if it waited for the held probe.
  for (const ms of [PERIOD, PERIOD + 1, 2 * PERIOD - 1]) assert.equal(await boardInfraFallback(db, ms), null, `${ms}`);
  assert.deepEqual(reads, ["catalog"]);
  open();
  await settled();
  assert.equal(await boardInfraFallback(db, 2 * PERIOD - 1), "empty");
  assert.deepEqual(reads, ["catalog", "coverage"]);
});

test("a probe that never answers takes its surface off the ranking a period after it started; the next one can bring it back", async (t) => {
  fresh(t);
  const { metrics } = captureMetrics(t);
  const { db, reads, views } = database();
  assert.equal(await boardInfraFallback(db, 0), null);
  const open = hold(views);
  assert.equal(await boardInfraFallback(db, PERIOD), null);
  assert.equal(await boardInfraFallback(db, 2 * PERIOD), "read_failed");
  assert.deepEqual(metrics().at(-1), { surface: "board", outcome: "fallback", reason: "read_failed", cause: "ProbeTimeout" });
  // Its late answer is not taken, and no other probe starts until the next period.
  open();
  await settled();
  assert.equal(await boardInfraFallback(db, 3 * PERIOD - 1), "read_failed");
  assert.equal(reads.filter((read) => read === "catalog").length, 2);
  assert.equal(await refreshed(() => boardInfraFallback(db, 3 * PERIOD)), null);
  // The same for a process's first probe: later requests do not join one that hangs.
  resetAccountPnlRankProbe();
  const release = hold(views);
  const first = boardInfraFallback(db, 0);
  assert.equal(await boardInfraFallback(db, PERIOD), "read_failed");
  release();
  assert.equal(await first, "read_failed");
});

test("a read that fails while a probe is in flight outlives that probe's answer", async (t) => {
  fresh(t);
  const { db, views } = database();
  assert.equal(await boardInfraFallback(db, 0), null);
  const open = hold(views);
  assert.equal(await boardInfraFallback(db, PERIOD), null);
  accountPnlRankReadFailed("board", sqlState("42P01"), PERIOD + 1);
  assert.equal(await boardInfraFallback(db, PERIOD + 1), "view_missing");
  open();
  await settled();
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
  assert.equal(await refreshed(() => boardInfraFallback(db, 100_000 + age_ms)), null);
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
  assert.deepEqual(await smartMoneyInfraRead(db, db, 0), LABEL);
  // The probe looks for every label column by the one set of names.
  for (const column of Object.values(SMART_MONEY_COLUMNS)) assert.ok(texts[0]!.includes(`'${column}'`), column);
  for (const [error, reason, cause] of [
    [new Error("query failed", { cause: sqlState("42703") }), "rule_columns_missing", "42703"],
    [sqlState("57014"), "label_read_failed", "57014"],
  ] as const) {
    smartMoneyLabelFailed(error, 10);
    assert.deepEqual(metrics().at(-1), { surface: "smart_money", outcome: "infra", reason, cause, age_ms: 10 });
    assert.deepEqual(await smartMoneyInfraRead(db, db, 10 + PERIOD - 1), RANK);
  }
  assert.deepEqual(await refreshed(() => smartMoneyInfraRead(db, db, 10 + PERIOD)), LABEL);
  // Columns absent (the earlier draft): our rule, reported once per probe.
  views.label = false;
  resetAccountPnlRankProbe();
  const before = metrics().length;
  for (let i = 0; i < 2; i += 1) assert.deepEqual(await smartMoneyInfraRead(db, db, 0), RANK);
  assert.deepEqual(metrics().slice(before), [{ surface: "smart_money", outcome: "infra", reason: "rule_columns_missing", age_ms: 0 }]);
});

test("the probe reads infra's stamp: one realized rule on every row, else our copy of the rule; a stamp that cannot be read costs the label only", async (t) => {
  fresh(t);
  const { metrics } = captureMetrics(t);
  const { db, views } = database();
  const probe = async (stamp: Views["stamp"], stampFails?: Error) => {
    resetAccountPnlRankProbe();
    Object.assign(views, { stamp, stampFails });
    return smartMoneyInfraRead(db, db, 0);
  };
  assert.deepEqual(await probe({ cutoffs: 0, cutoff: null, other_cutoff: null }), { source: "label", rule: { basis: "realized", cutoff: null } });
  for (const stamp of [{ basis: "net" }, { other_basis: "spot" }, { basis: "net", other_basis: "net" }, { bases: 2 }, { cutoffs: 2 }, { other_cutoff: "11" }, { cutoff: "-1", other_cutoff: "-1" }]) {
    assert.deepEqual(await probe(stamp), RANK, JSON.stringify(stamp));
    assert.deepEqual(metrics().at(-1), { surface: "smart_money", outcome: "infra", reason: "rule_stamp_unusable", age_ms: 0 }, JSON.stringify(stamp));
  }
  for (const [code, reason] of [["42703", "rule_columns_missing"], ["42883", "label_read_failed"]] as const) {
    assert.deepEqual(await probe({}, sqlState(code)), RANK, code);
    assert.deepEqual(metrics().at(-1), { surface: "smart_money", outcome: "infra", reason, cause: code, age_ms: 0 });
  }
});
