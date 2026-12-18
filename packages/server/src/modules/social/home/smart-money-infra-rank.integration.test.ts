import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { autocommitReader, type ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { SMART_MONEY_LEADERBOARD_LIMIT, type SmartMoneyPage } from "@blast/core/modules/social/contracts/smart-money.ts";
import { createSmartMoneyWallets, dropSmartMoneyWallets, seedSmartMoneyWallets, type SmartMoneyWallet } from "../../../../../core/test/fixtures/modules/database/role-fixtures.ts";
import { createActivityStreamFixture, activityWallets, activityAssets } from "../../../../test/fixtures/workspace/activity-stream-fixture.ts";
import { resetAccountPnlRankProbe } from "./account-pnl-rank.ts";
import { parseSmartMoney, readSmartMoney } from "./smart-money.ts";

const databaseUrl = process.env.MISSION_CONTROL_TEST_DATABASE_URL;

/** `social.account_pnl_rank` lines for one test (the suite turns metrics off). */
function captureRankMetrics(t: TestContext): () => Record<string, unknown>[] {
  const lines: string[] = [];
  const previous = process.env.MISSION_CONTROL_METRICS;
  process.env.MISSION_CONTROL_METRICS = "on";
  t.after(() => {
    if (previous === undefined) delete process.env.MISSION_CONTROL_METRICS;
    else process.env.MISSION_CONTROL_METRICS = previous;
  });
  t.mock.method(console, "info", (line: string) => { lines.push(String(line)); });
  return () => lines.flatMap((line) => {
    try {
      const value = JSON.parse(line) as Record<string, unknown>;
      return value.metric === "social.account_pnl_rank" ? [value] : [];
    } catch { return []; }
  });
}

type Mode = "leaderboard" | "profile" | "tags" | "wallet" | "chart";

/** Maya (two wallets shown by name), a second wallet of no one, and the worker's record of each: the pages Smart Money serves. */
async function smartMoneyFixture(t: TestContext) {
  const metrics = captureRankMetrics(t);
  resetAccountPnlRankProbe();
  const fixture = await createActivityStreamFixture(databaseUrl!, Date.now());
  t.after(async () => { resetAccountPnlRankProbe(); await fixture.close(); });
  const { admin, now } = fixture;
  // As the route reads: pages on the replica role, names on the primary (`blast_web`).
  const primary = autocommitReader(fixture.web, "social");
  const replica = autocommitReader(fixture.replica, "social");
  const { public: first, private: second, anonymous } = activityWallets;
  const mayaId = (await admin.query<{ id: string }>("SELECT account_id::text AS id FROM social_accounts WHERE callsign = 'maya'")).rows[0]!.id;
  const lateId = (await admin.query<{ id: string }>("SELECT account_id::text AS id FROM social_accounts WHERE callsign = 'late'")).rows[0]!.id;
  await admin.query(
    `INSERT INTO social_worker_state(name,value,updated_at)
     SELECT 'smart-money',jsonb_build_object('ready',true,'first','1','deployment',deployment_fingerprint,
       'after',ARRAY['1000'],'asOfMs',$1::bigint),now() FROM chain_read_v1.watermark`, [now]);
  await admin.query("UPDATE social_accounts SET portfolio_public = (privacy = 'public')");
  await admin.query("UPDATE blast_infra_fixture.presales SET lifecycle = 'migrated'");
  await admin.query("UPDATE social_account_wallets SET account_id = $1 WHERE address = $2", [mayaId, second]);
  /** The same worker record for each wallet: in profit, three profitable sales at its own checkpoint. */
  const record = async (wallet: string, checkpoint: number) => {
    await admin.query("INSERT INTO social_smart_positions VALUES ($1,$2,$3,900,0,true,0,0,false,31e18,0,0,false,1,31,31,0)", [wallet, activityAssets.coin, now - 120_000]);
    await admin.query(
      `INSERT INTO social_smart_trades
       SELECT $4::int||':'||n||':0:0', ARRAY[$4::int,n,0,0],$1,$2,$3,'tx','bluefin','sell',10,'SUI',20,2,1e18,1e18 FROM generate_series(1,3) n`,
      [wallet, activityAssets.coin, now - 120_000, checkpoint]);
  };
  await record(first, 900);
  await record(second, 899);
  const queries = (wallet: string, checkpoint: number): Record<Mode, string> => ({
    leaderboard: "leaderboard=1",
    profile: "callsign=maya",
    tags: `positions=${checkpoint}:1:0:0,${checkpoint}:2:0:0`,
    wallet: `wallet=${wallet}`,
    chart: `coin=${encodeURIComponent(activityAssets.coin)}&from_ms=${now - 600_000}&to_ms=${now}`,
  });
  const read = (query: string, options: Readonly<{ infraRank?: boolean; replica?: ReadableDatabase }> = {}) =>
    readSmartMoney(options.replica ?? replica, primary, parseSmartMoney(new URLSearchParams(query)), { infraRank: options.infraRank ?? true, nowMs: now });
  const readAll = async (wallet = second, checkpoint = 899, infraRank = true) => {
    const pages = {} as Record<Mode, SmartMoneyPage>;
    for (const [mode, query] of Object.entries(queries(wallet, checkpoint)) as [Mode, string][]) pages[mode] = await read(query, { infraRank });
    return pages;
  };
  const asOf = now - 30_000;
  const label = async (rows: readonly Omit<SmartMoneyWallet, "as_of_ms">[], rule?: Parameters<typeof seedSmartMoneyWallets>[2]) => {
    await seedSmartMoneyWallets(admin, rows.map((row) => ({ ...row, as_of_ms: asOf })), rule);
    resetAccountPnlRankProbe();
  };
  const last = () => { const { surface, outcome, reason, cause } = metrics().at(-1)!; return [surface, outcome, reason, cause]; };
  return { admin, now, replica, metrics, last, first, second, anonymous, mayaId, lateId, record, read, readAll, label };
}

const lone = (n: number): string => "0x" + (0xf000 + n).toString(16).padStart(64, "0");
/** Wallets ranked alone, from the top by realized USD. */
const fillers = (n: number) => Array.from({ length: n }, (_, i) => ({ wallet: lone(i), realized_usd: String(10_000 - i * 100) }));
const smartOf = (pages: Record<Mode, SmartMoneyPage>) => ({
  leaderboard: pages.leaderboard.wallets.map((w) => w.smart),
  profile: pages.profile.wallets.map((w) => w.smart),
  tags: pages.tags.trades.map((f) => f.smart),
  wallet: [...pages.wallet.wallets.map((w) => w.smart), ...pages.wallet.trades.map((f) => f.smart)],
  chart: pages.chart.trades.length,
});
const ALL_SMART = { leaderboard: [true, true], profile: [true, true], tags: [true, true], wallet: [true, true, true, true], chart: 6 };
const NONE_SMART = { leaderboard: [], profile: [false, false], tags: [false, false], wallet: [false, false, false, false], chart: 0 };

test("Smart Money on blast-infra's label: smart in every mode, the stamp on the page, the leaderboard by rank; any view that is not usable serves the worker's rule", { skip: !databaseUrl }, async (t) => {
  const { admin, replica, metrics, last, first, second, anonymous, mayaId, record, read, readAll, label } = await smartMoneyFixture(t);
  // Switched off: the worker's rule (any positive net), stamped as such; nothing probes the view.
  const off = await readAll(second, 899, false);
  assert.deepEqual(smartOf(off), ALL_SMART);
  for (const [mode, page] of Object.entries(off)) assert.deepEqual(page.smartRule, { basis: "net", cutoff: mode === "leaderboard" ? SMART_MONEY_LEADERBOARD_LIMIT : null }, mode);
  assert.deepEqual(metrics(), []);
  /** Switched on, the worker's pages, with one report of why. */
  const onWorker = async (reason: string, cause?: string) => {
    const before = metrics().length;
    assert.deepEqual(await readAll(), off, reason);
    assert.deepEqual([metrics().length - before, last()], [1, ["smart_money", "fallback", reason, cause]], reason);
  };
  await onWorker("view_missing");

  await createSmartMoneyWallets(admin);
  const maya = (realized_usd: string | null, rest: Partial<SmartMoneyWallet> = {}) => [first, second].map((wallet) => ({ wallet, account: mayaId, realized_usd, ...rest }));
  // Rank 11: in profit on the worker's positions, but not Smart Money anywhere.
  await label([...fillers(10), ...maya("50")]);
  const eleventh = await readAll();
  assert.deepEqual(smartOf(eleventh), NONE_SMART);
  for (const page of Object.values(eleventh)) assert.deepEqual(page.smartRule, { basis: "realized", cutoff: 10 });
  assert.deepEqual(last(), ["smart_money", "infra", undefined, undefined]);
  // The label decides, whatever the rank; its stamp is the page's. Trades and figures stay the worker's.
  await label([...fillers(10), ...maya("50", { smart_money: true })], { cutoff: 12 });
  const tagged = await readAll();
  assert.deepEqual(smartOf(tagged), ALL_SMART);
  const unstamped = (pages: Record<Mode, SmartMoneyPage>) => Object.entries(pages).map(([mode, page]) => ({ ...page, smartRule: mode }));
  assert.deepEqual(unstamped(tagged), unstamped(off));
  assert.deepEqual(tagged.chart.smartRule, { basis: "realized", cutoff: 12 });
  assert.doesNotMatch(JSON.stringify(tagged), /"account"/);
  await label(maya("9999", { smart_money: false }));
  assert.deepEqual(smartOf(await readAll()), NONE_SMART);
  // Never from a row without a realized figure or rank.
  for (const unread of [{ realized_usd: null }, { unranked: true }]) {
    await label([...maya("9850", { smart_money: true, ...unread }), ...fillers(2)]);
    assert.deepEqual(smartOf(await readAll()), NONE_SMART, JSON.stringify(unread));
  }

  // The leaderboard is in infra's order, not the addresses'.
  const [lower, higher] = [lone(40), lone(50)];
  await record(lower, 898);
  await record(higher, 897);
  await label([{ wallet: lower, realized_usd: "8000" }, { wallet: higher, realized_usd: "9000" }, ...maya("8500")]);
  assert.deepEqual((await read("leaderboard=1")).wallets.map((w) => [w.wallet, w.callsign]), [[higher, null], [first, "maya"], [second, "maya"], [lower, null]]);
  for (const table of ["social_smart_positions", "social_smart_trades"]) await admin.query(`DELETE FROM ${table} WHERE actor = ANY($1)`, [[lower, higher]]);

  // Another scope or basis, rows that disagree, an incomplete view, no row: the worker's rule for the whole page.
  for (const rule of [{ scope: "all_links" }, { basis: "net" }, { cutoff: -1 }]) {
    await label(maya("9850"), rule);
    await onWorker("rule_unusable");
  }
  for (const change of ["smart_money_scope = 'all_links'", "smart_money_basis = 'net'", "smart_money_cutoff = 9", "smart_money_cutoff = NULL"]) {
    await label([...maya("9850"), { wallet: anonymous, realized_usd: "1" }]);
    await admin.query(`UPDATE blast_infra_fixture.smart_money_wallets SET ${change} WHERE wallet = $1`, [anonymous]);
    await onWorker("rule_unusable");
  }
  await label([]);
  await onWorker("empty");
  await label(maya("9850"));
  await admin.query("REVOKE SELECT ON chain_read_v1.smart_money_wallets FROM blast_replica");
  await onWorker("no_privilege");
  await admin.query("GRANT SELECT ON chain_read_v1.smart_money_wallets TO blast_replica");
  await admin.query("ALTER VIEW chain_read_v1.smart_money_wallets RENAME COLUMN smart_money_scope TO scope");
  resetAccountPnlRankProbe();
  await onWorker("columns_missing");
  await admin.query("ALTER VIEW chain_read_v1.smart_money_wallets RENAME COLUMN scope TO smart_money_scope");

  // A read that fails after its probe passed, for any reason; and when the worker's read fails too, its error is the request's.
  const failing = (when: (sql: string) => boolean, code: string, db = replica): ReadableDatabase => ({
    read: (sql, values, rowMode) => (when(sql) ? Promise.reject(new Error("query failed", { cause: Object.assign(new Error("database"), { code }) })) : db.read(sql, values, rowMode)),
  });
  const isInfra = (sql: string) => sql.includes("smart_wallets AS MATERIALIZED");
  for (const code of ["57014", "42883", "42804"]) {
    resetAccountPnlRankProbe();
    assert.deepEqual(await read("leaderboard=1", { replica: failing(isInfra, code) }), off.leaderboard, code);
    assert.deepEqual(last(), ["smart_money", "fallback", "read_failed", code]);
  }
  resetAccountPnlRankProbe();
  await assert.rejects(read("leaderboard=1", { replica: failing(isInfra, "42883", failing((sql) => sql.includes("social_smart_progress"), "53300")) }),
    (error: Error) => (error.cause as { code?: string }).code === "53300");
  // Infra rolls back under a fresh probe.
  resetAccountPnlRankProbe();
  assert.deepEqual(smartOf(await readAll()), ALL_SMART);
  await dropSmartMoneyWallets(admin);
  await onWorker("view_missing", "42P01");
});

test("Smart Money on blast-infra's label: a wallet ranked alone reads the same whoever holds it, in every mode", { skip: !databaseUrl }, async (t) => {
  const { admin, now, first, second, anonymous, mayaId, lateId, record, readAll, label } = await smartMoneyFixture(t);
  await createSmartMoneyWallets(admin);
  await record(anonymous, 898);
  // One record and one label for both wallets: `second` is held by an account that does not show it, `anonymous` is in no link table.
  const unshown = {
    "a private account": ["UPDATE social_accounts SET privacy = 'private', sharing_since = NULL, portfolio_public = false WHERE account_id = $1", []],
    "an account that does not show its portfolio": ["UPDATE social_accounts SET privacy = 'public', sharing_since = to_timestamp($2 / 1000.0), portfolio_public = false WHERE account_id = $1", [now - 3_600_000]],
    "an account that starts sharing later": ["UPDATE social_accounts SET privacy = 'public', sharing_since = now() + interval '1 hour', portfolio_public = true WHERE account_id = $1", []],
  } as const;
  for (const smart of ["9000", "-1"]) {
    await label([{ wallet: first, account: mayaId, realized_usd: "5000" }, { wallet: second, realized_usd: smart }, { wallet: anonymous, realized_usd: smart }]);
    await admin.query("DELETE FROM social_account_wallets WHERE address = $1", [second]);
    const unlinked = await readAll(second, 899);
    assert.deepEqual(unlinked.wallet.wallets.map((w) => [w.callsign, w.smart]), [[null, smart === "9000"]]);
    await admin.query("INSERT INTO social_account_wallets (address, account_id, verified_at) VALUES ($1, $2, to_timestamp($3 / 1000.0))", [second, lateId, now - 86_400_000]);
    for (const [holder, [sql, values]] of Object.entries(unshown)) {
      await admin.query(sql, [lateId, ...values]);
      const held = await readAll(second, 899);
      // The same wallet, with and without its link: the same bytes.
      assert.equal(JSON.stringify(held), JSON.stringify(unlinked), holder);
      // And beside the wallet of no one: the same but for the address and the trades' own ids.
      const beside = await readAll(anonymous, 898);
      const bare = (text: string) => text.replaceAll(second, "W").replaceAll(anonymous, "W").replaceAll(/"89[89]:/g, '"N:');
      for (const mode of ["wallet", "tags"] as const) assert.equal(bare(JSON.stringify(held[mode])), bare(JSON.stringify(beside[mode])), `${holder}: ${mode}`);
      for (const [mode, rows] of [["leaderboard", held.leaderboard.wallets], ["chart", held.chart.trades]] as const) {
        const of = (wallet: string) => rows.filter((row) => row.wallet === wallet).map((row) => bare(JSON.stringify(row)));
        assert.deepEqual(of(second), of(anonymous), `${holder}: ${mode}`);
        assert.equal(of(second).length > 0, smart === "9000", `${holder}: ${mode}`);
      }
    }
  }
});

test("Smart Money on blast-infra's label: until infra regroups, a wallet no longer shown is unnamed and untagged, and one newly shown is named with its own tag", { skip: !databaseUrl }, async (t) => {
  const { admin, replica, first, second, mayaId, lateId, read, readAll, label } = await smartMoneyFixture(t);
  await createSmartMoneyWallets(admin);
  await label([first, second].map((wallet) => ({ wallet, account: mayaId, realized_usd: "9000" })));
  assert.deepEqual(smartOf(await readAll()), ALL_SMART);
  const names = (pages: Record<Mode, SmartMoneyPage>) => ({
    leaderboard: pages.leaderboard.wallets.map((w) => [w.wallet, w.callsign, w.smart]), profile: pages.profile.wallets.length,
    tags: pages.tags.trades.map((f) => [f.callsign, f.smart]), wallet: pages.wallet.wallets.map((w) => [w.callsign, w.smart]), chart: pages.chart.trades.length,
  });
  // Shown to not shown, infra still grouping both under Maya.
  await admin.query("UPDATE social_accounts SET portfolio_public = false WHERE account_id = $1", [mayaId]);
  assert.deepEqual(names(await readAll()), { leaderboard: [], profile: 0, tags: [[null, false], [null, false]], wallet: [[null, false]], chart: 0 });
  // Infra regroups: each wallet alone, with its own tag.
  await label([{ wallet: first, realized_usd: "5000" }, { wallet: second, realized_usd: "4000" }]);
  const alone = { leaderboard: [[first, null, true], [second, null, true]], profile: 0, tags: [[null, true], [null, true]], wallet: [[null, true]], chart: 6 };
  assert.deepEqual(names(await readAll()), alone);
  // Not shown to shown, infra still ranking them alone.
  await admin.query("UPDATE social_accounts SET portfolio_public = true WHERE account_id = $1", [mayaId]);
  assert.deepEqual(names(await readAll()), { leaderboard: [[first, "maya", true], [second, "maya", true]], profile: 2, tags: [["maya", true], ["maya", true]], wallet: [["maya", true]], chart: 6 });
  // One wallet unlinked while its group stands: only that one loses its name and tag.
  await label([first, second].map((wallet) => ({ wallet, account: mayaId, realized_usd: "9000" })));
  await admin.query("DELETE FROM social_account_wallets WHERE address = $1", [second]);
  assert.deepEqual(names(await readAll()), { leaderboard: [[first, "maya", true]], profile: 1, tags: [[null, false], [null, false]], wallet: [[null, false]], chart: 3 });
  // Now shown for another account than the one infra ranked it under.
  await admin.query("UPDATE social_accounts SET sharing_since = now() - interval '1 hour', portfolio_public = true WHERE account_id = $1", [lateId]);
  await admin.query("INSERT INTO social_account_wallets (address, account_id, verified_at) VALUES ($1, $2, now() - interval '1 hour')", [second, lateId]);
  assert.deepEqual((await read("wallet=" + second)).wallets.map((w) => [w.callsign, w.smart]), [[null, false]]);
  await label([{ wallet: second, account: lateId, realized_usd: "9000" }]);
  assert.deepEqual((await read("wallet=" + second)).wallets.map((w) => [w.callsign, w.smart]), [["late", true]]);

  // The primary decides: the account stops showing its wallets after the replica was read.
  const behind: ReadableDatabase = {
    read: async (sql, values, rowMode) => {
      const result = await replica.read(sql, values, rowMode);
      if (sql.includes("smart_wallets AS MATERIALIZED")) await admin.query("UPDATE social_accounts SET portfolio_public = false WHERE account_id = $1", [lateId]);
      return result;
    },
  } as ReadableDatabase;
  assert.deepEqual((await read("wallet=" + second, { replica: behind })).wallets.map((w) => [w.callsign, w.smart]), [[null, false]]);
});
