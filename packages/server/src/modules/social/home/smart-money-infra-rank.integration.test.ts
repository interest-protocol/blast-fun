import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { autocommitReader, type ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { SMART_MONEY_LEADERBOARD_LIMIT, SMART_MONEY_RANK_CUTOFF, type SmartMoneyPage } from "@blast/core/modules/social/contracts/smart-money.ts";
import { createAccountPnlRank, dropAccountPnlRank, seedAccountPnlRank, type AccountPnlRankEntity } from "../../../../../core/test/fixtures/modules/database/role-fixtures.ts";
import { createActivityStreamFixture, activityWallets, activityAssets } from "../../../../test/fixtures/workspace/activity-stream-fixture.ts";
import { boardInfraFallback, resetAccountPnlRankProbe } from "./account-pnl-rank.ts";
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

const lone = (n: number): string => "0x" + (0xf000 + n).toString(16).padStart(64, "0");

test(
  "Smart Money on blast-infra's ranking: smart is blast-infra's label by wallet in every mode, its stamp on the page; without the label columns our copy of its rule; off or absent the worker's rule",
  { skip: !databaseUrl },
  async (t) => {
    const metrics = captureRankMetrics(t);
    const fixture = await createActivityStreamFixture(databaseUrl!, Date.now());
    const { admin, now } = fixture;
    // As the route reads: pages on the replica role, infra's stamp and the final visibility on the primary (`blast_web`).
    const primary = autocommitReader(fixture.web, "social");
    const replica = autocommitReader(fixture.replica, "social");
    const coin = encodeURIComponent(activityAssets.coin);
    const MODES = {
      leaderboard: "leaderboard=1",
      profile: "callsign=maya",
      wallet: "wallet=" + activityWallets.private,
      chart: "coin=" + coin + "&from_ms=" + (now - 600_000) + "&to_ms=" + now,
    } as const;
    const readWallet = async () => readSmartMoney(replica, primary, parseSmartMoney(new URLSearchParams(MODES.wallet)), { infraRank: true, nowMs: now });
    const readAll = async (infraRank?: boolean) => {
      const pages = {} as Record<keyof typeof MODES, SmartMoneyPage>;
      for (const [mode, q] of Object.entries(MODES) as [keyof typeof MODES, string][]) {
        pages[mode] = await readSmartMoney(replica, primary, parseSmartMoney(new URLSearchParams(q)), { infraRank, nowMs: now });
      }
      return pages;
    };
    /** A reader whose statements matching `when` fail, as a timeout or a moved type would. */
    const failing = (db: ReadableDatabase, when: (sql: string) => boolean, code: string): ReadableDatabase => ({
      read: (sql, values, rowMode) => (when(sql) ? Promise.reject(new Error("query failed", { cause: Object.assign(new Error("database"), { code }) })) : db.read(sql, values, rowMode)),
    });
    const readOn = (from: Readonly<{ replica?: ReadableDatabase; primary?: ReadableDatabase }>, q: string) =>
      readSmartMoney(from.replica ?? replica, from.primary ?? primary, parseSmartMoney(new URLSearchParams(q)), { infraRank: true, nowMs: now });
    const addPositions = (wallets: readonly string[]) => admin.query(
      `INSERT INTO social_smart_positions SELECT w,$1,$2,900,0,true,0,0,false,31e18,0,0,false,1,31,31,0 FROM unnest($3::text[]) w`,
      [activityAssets.coin, now - 120_000, wallets],
    );
    /** Three profitable sales, each at `checkpoint`. */
    const addSales = (wallet: string, checkpoint: number) => admin.query(
      `INSERT INTO social_smart_trades
       SELECT $4::int||':'||n||':0:0', ARRAY[$4::int,n,0,0],$1,$2,$3,'tx','bluefin','sell',10,'SUI',20,2,1e18,1e18 FROM generate_series(1,3) n`,
      [wallet, activityAssets.coin, now - 120_000, checkpoint],
    );
    /** Maya's wallets' `smart` on each surface. */
    const smartOf = (pages: Awaited<ReturnType<typeof readAll>>) => ({
      leaderboard: pages.leaderboard.wallets.map((w) => w.smart),
      profile: pages.profile.wallets.map((w) => w.smart),
      trades: [...new Set(pages.profile.trades.map((f) => f.smart))],
      chart: pages.chart.trades.length,
    });
    const asOf = now - 30_000;
    // Lone wallets ranked from the top by realized USD.
    const fillers = (n: number, from = 0): AccountPnlRankEntity[] => Array.from({ length: n }, (_, i) => ({
      entity: lone(from + i), entity_kind: "wallet", realized_usd: String(10_000 - (from + i) * 100), wallets: [lone(from + i)], as_of_ms: asOf,
    }));
    const mayaId = (await admin.query<{ id: string }>("SELECT account_id::text AS id FROM social_accounts WHERE callsign = 'maya'")).rows[0]!.id;
    const maya = (realized: string): AccountPnlRankEntity => ({ entity: mayaId, realized_usd: realized, wallets: [activityWallets.public, activityWallets.private], as_of_ms: asOf });
    try {
      await admin.query(
        `INSERT INTO social_worker_state(name,value,updated_at)
         SELECT 'smart-money',jsonb_build_object('ready',true,'first','1','deployment',deployment_fingerprint,
           'after',ARRAY['1000'],'asOfMs',$1::bigint),now() FROM chain_read_v1.watermark`,
        [now],
      );
      await admin.query("UPDATE social_accounts SET portfolio_public = true");
      await admin.query("UPDATE blast_infra_fixture.presales SET lifecycle = 'migrated'");
      // Maya holds two wallets, both in profit on the worker's positions; the first sold three times.
      await admin.query("UPDATE social_account_wallets SET account_id = $1 WHERE address = $2", [mayaId, activityWallets.private]);
      await addPositions([activityWallets.public, activityWallets.private]);
      await addSales(activityWallets.public, 900);

      // Switched off: the worker's rule (any positive net), stamped as such; nothing probes the views.
      const off = await readAll();
      assert.deepEqual(smartOf(off), { leaderboard: [true, true], profile: [true, true], trades: [true], chart: 3 });
      // Each read stamps what it tags: the leaderboard lists the best 50 by net, every other read any positive net.
      for (const [mode, page] of Object.entries(off)) {
        assert.deepEqual(page.smartRule, { basis: "net", cutoff: mode === "leaderboard" ? SMART_MONEY_LEADERBOARD_LIMIT : null }, mode);
      }
      assert.deepEqual(metrics(), []);

      // Switched on, views absent: the same pages, and the fallback reported once.
      assert.deepEqual(await readAll(true), off);
      assert.deepEqual(metrics().map(({ surface, outcome, reason }) => ({ surface, outcome, reason })),
        [{ surface: "smart_money", outcome: "fallback", reason: "view_missing" }]);

      await createAccountPnlRank(admin);
      const on = async (entities: readonly AccountPnlRankEntity[]) => {
        await seedAccountPnlRank(admin, entities);
        resetAccountPnlRankProbe();
        return readAll(true);
      };
      // Ten entities above her: in profit on the worker's positions, but rank 11, so not smart anywhere and
      // not on the leaderboard, which lists exactly the Smart Money wallets (the lone ones have no worker record).
      const eleventh = await on([...fillers(10), maya("50")]);
      assert.deepEqual(smartOf(eleventh), { leaderboard: [], profile: [false, false], trades: [false], chart: 0 });
      for (const page of Object.values(eleventh)) assert.deepEqual(page.smartRule, { basis: "realized", cutoff: SMART_MONEY_RANK_CUTOFF });
      // This draft of the views has no label columns: our copy of the rule, reported.
      const reported = metrics().at(-1)!;
      assert.deepEqual([reported.surface, reported.outcome, reported.reason, reported.age_ms], ["smart_money", "infra", "rule_columns_missing", 30_000]);

      // Rank 3: smart in every mode, on both wallets the ranking counted for her account, the wallet's own read too.
      const third = await on([...fillers(2), maya("9850"), ...fillers(8, 2)]);
      assert.deepEqual(smartOf(third), { leaderboard: [true, true], profile: [true, true], trades: [true], chart: 3 });
      assert.deepEqual(third.wallet.wallets.map((w) => [w.wallet, w.smart]), [[activityWallets.private, true]]);
      // The rest of the page is the worker's: the same figures, wins and fills.
      const unsmart = (pages: Awaited<ReturnType<typeof readAll>>) => pages.leaderboard.wallets.map((w) => ({ ...w, smart: null }));
      assert.deepEqual(unsmart(third), unsmart(off));

      // A tie at the cutoff tags every entity on it (here eleven).
      const tied = await on([...fillers(9), { ...fillers(1, 9)[0]!, realized_usd: "1" }, maya("1")]);
      assert.deepEqual(smartOf(tied).leaderboard, [true, true]);

      // Top ranked but not in profit (fewer than ten entities are): not smart.
      assert.deepEqual(smartOf(await on([maya("-5")])), { leaderboard: [], profile: [false, false], trades: [false], chart: 0 });
      assert.deepEqual(smartOf(await on([maya("0")])).profile, [false, false]);

      // Rank 1, but her account stops sharing: absent wherever the feed hides it; the wallet's own read shows
      // it unnamed and untagged, since the account's tag would tell anyone the address is a top account's.
      await on([maya("9999")]);
      await admin.query("UPDATE social_accounts SET portfolio_public = false WHERE account_id = $1", [mayaId]);
      await addSales(activityWallets.private, 899);
      const hidden = await readAll(true);
      assert.deepEqual([hidden.leaderboard.wallets, hidden.profile.wallets, hidden.chart.trades], [[], [], []]);
      assert.deepEqual(hidden.wallet.wallets.map((w) => [w.callsign, w.smart]), [[null, false]]);
      assert.deepEqual(hidden.wallet.trades.map((f) => [f.callsign, f.smart]), Array.from({ length: 3 }, () => [null, false]), "its fills are untagged too");
      // Ranked on its own (a lone wallet), the same wallet carries its own tag: it tells nothing about an account.
      await on([{ entity: activityWallets.private, entity_kind: "wallet", realized_usd: "9999", wallets: [activityWallets.private], as_of_ms: asOf }]);
      const alone = await readWallet();
      assert.deepEqual([alone.wallets.map((w) => [w.callsign, w.smart]), alone.trades.map((f) => f.smart)], [[[null, true]], [true, true, true]]);
      await admin.query("DELETE FROM social_smart_trades WHERE actor = $1", [activityWallets.private]);
      await admin.query("UPDATE social_accounts SET portfolio_public = true WHERE account_id = $1", [mayaId]);

      // Infra rolls back under a fresh probe: the read fails, the request is the worker's, the fallback is reported.
      await dropAccountPnlRank(admin);
      assert.deepEqual(await readAll(true), off);
      const fellBack = metrics().at(-1)!;
      assert.deepEqual([fellBack.surface, fellBack.outcome, fellBack.reason], ["smart_money", "fallback", "view_missing"]);

      // The final views carry blast-infra's label: its tag decides, even against the rule, and its stamp is the page's.
      await createAccountPnlRank(admin, { label: true });
      const labelled = async (entities: readonly AccountPnlRankEntity[], rule?: { basis: string; cutoff: number }) => {
        await seedAccountPnlRank(admin, entities, rule);
        resetAccountPnlRankProbe();
        return readAll(true);
      };
      const untagged = await labelled([...fillers(2), { ...maya("9850"), smart_money: false }, ...fillers(8, 2)], { basis: "realized", cutoff: 7 });
      assert.deepEqual(smartOf(untagged), { leaderboard: [], profile: [false, false], trades: [false], chart: 0 });
      for (const page of Object.values(untagged)) assert.deepEqual(page.smartRule, { basis: "realized", cutoff: 7 });
      const labelReported = metrics().at(-1)!;
      assert.deepEqual([labelReported.surface, labelReported.outcome, labelReported.reason], ["smart_money", "infra", undefined]);
      const tagged = await labelled([...fillers(10), { ...maya("50"), smart_money: true }]);
      assert.deepEqual(smartOf(tagged), { leaderboard: [true, true], profile: [true, true], trades: [true], chart: 3 });
      for (const page of Object.values(tagged)) assert.deepEqual(page.smartRule, { basis: "realized", cutoff: SMART_MONEY_RANK_CUTOFF });
      // The label obeys the same privacy rule in a wallet's own read.
      await admin.query("UPDATE social_accounts SET portfolio_public = false WHERE account_id = $1", [mayaId]);
      assert.deepEqual((await readWallet()).wallets.map((w) => [w.callsign, w.smart]), [[null, false]]);
      await admin.query("UPDATE social_accounts SET portfolio_public = true WHERE account_id = $1", [mayaId]);

      // A replica without the grant: the probe finds it there and the worker's rule serves; the board, which
      // reads on the primary alone, stays on blast-infra's ranking.
      await admin.query("REVOKE SELECT ON chain_read_v1.account_pnl_rank_wallets FROM blast_replica");
      resetAccountPnlRankProbe();
      assert.deepEqual(await readAll(true), off);
      const denied = metrics().at(-1)!;
      assert.deepEqual([denied.surface, denied.outcome, denied.reason], ["smart_money", "fallback", "no_privilege"]);
      assert.equal(await boardInfraFallback(primary, now), null);
      await admin.query("GRANT SELECT ON chain_read_v1.account_pnl_rank_wallets TO blast_replica");

      // The label columns vanish under the cached probe (the read fails with 42703): our copy of the rule
      // serves, not the worker's.
      await labelled([...fillers(10), maya("50")]);
      await dropAccountPnlRank(admin);
      await createAccountPnlRank(admin);
      await seedAccountPnlRank(admin, [...fillers(10), maya("50")]);
      const ruled = await readAll(true);
      assert.deepEqual(smartOf(ruled), { leaderboard: [], profile: [false, false], trades: [false], chart: 0 });
      for (const page of Object.values(ruled)) assert.deepEqual(page.smartRule, { basis: "realized", cutoff: SMART_MONEY_RANK_CUTOFF });
      const ruleReported = metrics().at(-1)!;
      assert.deepEqual([ruleReported.surface, ruleReported.outcome, ruleReported.reason], ["smart_money", "infra", "rule_columns_missing"]);

      await dropAccountPnlRank(admin);
      await createAccountPnlRank(admin, { label: true });

      // Any failure degrades one step at a time, whatever its code: the label, our copy of its rule, the worker's rule.
      await labelled([...fillers(2), { ...maya("9850"), smart_money: false }], { basis: "realized", cutoff: 7 });
      const isLabel = (sql: string) => sql.includes("w.smart_money AND");
      const isInfra = (sql: string) => sql.includes("smart_wallets AS MATERIALIZED");
      for (const code of ["57014", "42883", "42804"]) {
        resetAccountPnlRankProbe();
        const copy = await readOn({ replica: failing(replica, isLabel, code) }, MODES.leaderboard);
        assert.deepEqual([copy.wallets.map((w) => w.smart), copy.smartRule], [[true, true], { basis: "realized", cutoff: SMART_MONEY_RANK_CUTOFF }], code);
        assert.deepEqual([metrics().at(-1)!.outcome, metrics().at(-1)!.reason, metrics().at(-1)!.cause], ["infra", "label_read_failed", code]);
        resetAccountPnlRankProbe();
        assert.deepEqual(await readOn({ replica: failing(replica, isInfra, code) }, MODES.leaderboard), off.leaderboard, code);
        assert.deepEqual([metrics().at(-1)!.outcome, metrics().at(-1)!.reason, metrics().at(-1)!.cause], ["fallback", "read_failed", code]);
      }
      // When the worker's read fails too, its error is the one reported.
      resetAccountPnlRankProbe();
      await assert.rejects(readOn({ replica: failing(failing(replica, (sql) => sql.includes("social_smart_progress"), "53300"), isInfra, "42883") }, MODES.leaderboard),
        (error: Error) => (error.cause as { code?: string }).code === "53300");

      // A failure once the ranking was read is the request's, and Smart Money stays on the ranking.
      resetAccountPnlRankProbe();
      await assert.rejects(readOn({ primary: failing(primary, (sql) => sql.includes("AS visible"), "57014") }, MODES.leaderboard),
        (error: Error) => (error.cause as { code?: string }).code === "57014");
      assert.equal(metrics().at(-1)!.outcome, "infra");

      // The stamp must be one realized rule on every row; otherwise our copy of the rule tags and stamps.
      const stampOf = async (change: string) => {
        await labelled([...fillers(2), maya("9850")], { basis: "realized", cutoff: 7 });
        await admin.query(`UPDATE blast_infra_fixture.account_pnl_ranks SET ${change}`);
        resetAccountPnlRankProbe();
        const page = await readOn({}, MODES.leaderboard);
        return [page.smartRule?.cutoff, metrics().at(-1)!.reason];
      };
      assert.deepEqual(await stampOf("listed = listed"), [7, undefined]);
      for (const change of ["smart_money_basis = 'net'", "smart_money_basis = 'net' WHERE entity_kind = 'wallet'", "smart_money_cutoff = 8 WHERE entity_kind = 'wallet'", "smart_money_cutoff = -1"]) {
        assert.deepEqual(await stampOf(change), [SMART_MONEY_RANK_CUTOFF, "rule_stamp_unusable"], change);
      }

      // A ranking with no wallet rows cannot tag anyone: the worker's rule serves, not an empty Smart Money.
      await labelled([{ ...maya("9850"), wallets: [] }]);
      assert.deepEqual(await readAll(true), off);
      assert.deepEqual([metrics().at(-1)!.outcome, metrics().at(-1)!.reason], ["fallback", "empty"]);

      // A row without a realized figure or rank never tags, even if labelled, on either read; nor does it break the order.
      for (const unread of [{ ...maya("9850"), realized_usd: null }, { ...maya("9850"), unranked: true }]) {
        const page = await labelled([{ ...unread, smart_money: true }, ...fillers(2)]);
        assert.deepEqual(smartOf(page), { leaderboard: [], profile: [false, false], trades: [false], chart: 0 });
        const copy = await readOn({ replica: failing(replica, isLabel, "42703") }, MODES.leaderboard);
        assert.deepEqual([copy.wallets, copy.smartRule?.cutoff, metrics().at(-1)!.reason], [[], SMART_MONEY_RANK_CUTOFF, "rule_columns_missing"]);
      }

      // The leaderboard is in infra's order, not the addresses': the higher address ranks first here.
      const [lower, higher, left] = [lone(40), lone(50), lone(60)];
      await addPositions([lower, higher, left]);
      const solo = (wallet: string, realized_usd: string): AccountPnlRankEntity => ({ entity: wallet, entity_kind: "wallet", realized_usd, wallets: [wallet], as_of_ms: asOf });
      const ordered = await labelled([solo(lower, "8000"), solo(higher, "9000")]);
      assert.deepEqual(ordered.leaderboard.wallets.map((w) => w.wallet), [higher, lower]);

      // An account's row tags only its publicly linked wallets: not one no link table has, in any mode.
      const stale = await labelled([{ ...maya("9850"), wallets: [activityWallets.public, activityWallets.private, left] }]);
      assert.deepEqual(stale.leaderboard.wallets.map((w) => w.callsign), ["maya", "maya"]);
      const orphan = await readOn({}, "wallet=" + left);
      assert.deepEqual(orphan.wallets.map((w) => [w.wallet, w.callsign, w.smart]), [[left, null, false]]);
      assert.doesNotMatch(JSON.stringify([stale, orphan]), /ownTag/);

      // The replica still has the link when the primary does not: the account's tag goes with the identity.
      const behind = (change: string): ReadableDatabase => ({
        read: async (sql, values, rowMode) => {
          const result = await replica.read(sql, values, rowMode);
          if (isInfra(sql)) await admin.query(change);
          return result;
        },
      } as ReadableDatabase);
      const stopSharing = `UPDATE social_accounts SET portfolio_public = false WHERE account_id = '${mayaId}'`;
      const unlink = `DELETE FROM social_account_wallets WHERE address = '${activityWallets.private}'`;
      assert.deepEqual((await readOn({ replica: behind(stopSharing) }, MODES.wallet)).wallets.map((w) => [w.callsign, w.smart]), [[null, false]]);
      await admin.query("UPDATE social_accounts SET portfolio_public = true WHERE account_id = $1", [mayaId]);
      assert.deepEqual((await readWallet()).wallets.map((w) => [w.callsign, w.smart]), [["maya", true]]);
      assert.deepEqual((await readOn({ replica: behind(unlink) }, MODES.leaderboard)).wallets.map((w) => [w.wallet, w.callsign]), [[activityWallets.public, "maya"]]);
    } finally {
      resetAccountPnlRankProbe();
      await fixture.close();
    }
  },
);
