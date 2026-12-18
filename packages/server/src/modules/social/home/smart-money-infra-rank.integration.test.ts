import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { autocommitReader } from "@blast/core/modules/database/transaction.ts";
import { SMART_MONEY_LEADERBOARD_LIMIT, SMART_MONEY_RANK_CUTOFF, type SmartMoneyPage } from "@blast/core/modules/social/contracts/smart-money.ts";
import { createAccountPnlRank, dropAccountPnlRank, seedAccountPnlRank, type AccountPnlRankEntity } from "../../../../../core/test/fixtures/modules/database/role-fixtures.ts";
import { createActivityStreamFixture, activityWallets, activityAssets } from "../../../../test/fixtures/workspace/activity-stream-fixture.ts";
import { accountPnlRankAvailable, resetAccountPnlRankProbe } from "./account-pnl-rank.ts";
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
    // As the route reads: levels on the primary (`blast_web`), every other mode on the replica role.
    const primary = autocommitReader(fixture.web, "social");
    const replica = autocommitReader(fixture.replica, "social");
    const coin = encodeURIComponent(activityAssets.coin);
    const MODES = {
      leaderboard: "leaderboard=1",
      profile: "callsign=maya",
      wallet: "wallet=" + activityWallets.private,
      chart: "coin=" + coin + "&from_ms=" + (now - 600_000) + "&to_ms=" + now,
      levels: "coin=" + coin + "&levels=1",
    } as const;
    const readWallet = async () => readSmartMoney(replica, primary, parseSmartMoney(new URLSearchParams(MODES.wallet)), { infraRank: true, nowMs: now });
    const readAll = async (infraRank?: boolean) => {
      const pages = {} as Record<keyof typeof MODES, SmartMoneyPage>;
      for (const [mode, q] of Object.entries(MODES) as [keyof typeof MODES, string][]) {
        pages[mode] = await readSmartMoney(replica, primary, parseSmartMoney(new URLSearchParams(q)), { infraRank, nowMs: now });
      }
      return pages;
    };
    /** Maya's wallets' `smart` on each surface. */
    const smartOf = (pages: Awaited<ReturnType<typeof readAll>>) => ({
      leaderboard: pages.leaderboard.wallets.map((w) => w.smart),
      profile: pages.profile.wallets.map((w) => w.smart),
      trades: [...new Set(pages.profile.trades.map((f) => f.smart))],
      chart: pages.chart.trades.length,
      levels: pages.levels.levels!.smart.wallets,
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
      await admin.query(
        `INSERT INTO social_smart_positions
         SELECT w,$1,$2,900,0,true,0,0,false,31e18,0,0,false,1,31,31,0 FROM unnest($3::text[]) w`,
        [activityAssets.coin, now - 120_000, [activityWallets.public, activityWallets.private]],
      );
      await admin.query(
        `INSERT INTO social_smart_trades
         SELECT '900:'||n||':0:0', ARRAY[900,n,0,0],$1,$2,$3,'tx','bluefin','sell',10,'SUI',20,2,1e18,1e18
         FROM generate_series(1,3) n`,
        [activityWallets.public, activityAssets.coin, now - 120_000],
      );

      // Switched off: the worker's rule (any positive net), stamped as such; nothing probes the views.
      const off = await readAll();
      assert.deepEqual(smartOf(off), { leaderboard: [true, true], profile: [true, true], trades: [true], chart: 3, levels: 1 });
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
      assert.deepEqual(smartOf(eleventh), { leaderboard: [], profile: [false, false], trades: [false], chart: 0, levels: 0 });
      for (const page of Object.values(eleventh)) assert.deepEqual(page.smartRule, { basis: "realized", cutoff: SMART_MONEY_RANK_CUTOFF });
      // This draft of the views has no label columns: our copy of the rule, reported.
      const reported = metrics().at(-1)!;
      assert.deepEqual([reported.surface, reported.outcome, reported.reason, reported.age_ms], ["smart_money", "infra", "rule_columns_missing", 30_000]);

      // Rank 3: smart in every mode, on both wallets the ranking counted for her account, the wallet's own read too.
      const third = await on([...fillers(2), maya("9850"), ...fillers(8, 2)]);
      assert.deepEqual(smartOf(third), { leaderboard: [true, true], profile: [true, true], trades: [true], chart: 3, levels: 1 });
      assert.deepEqual(third.wallet.wallets.map((w) => [w.wallet, w.smart]), [[activityWallets.private, true]]);
      // The rest of the page is the worker's: the same figures, wins and fills.
      const unsmart = (pages: Awaited<ReturnType<typeof readAll>>) => pages.leaderboard.wallets.map((w) => ({ ...w, smart: null }));
      assert.deepEqual(unsmart(third), unsmart(off));

      // A tie at the cutoff tags every entity on it (here eleven).
      const tied = await on([...fillers(9), { ...fillers(1, 9)[0]!, realized_usd: "1" }, maya("1")]);
      assert.deepEqual(smartOf(tied).leaderboard, [true, true]);

      // Top ranked but not in profit (fewer than ten entities are): not smart.
      assert.deepEqual(smartOf(await on([maya("-5")])), { leaderboard: [], profile: [false, false], trades: [false], chart: 0, levels: 0 });
      assert.deepEqual(smartOf(await on([maya("0")])).profile, [false, false]);

      // Rank 1, but her account stops sharing: absent wherever the feed hides it; the wallet's own read shows
      // it unnamed and untagged, since the account's tag would tell anyone the address is a top account's.
      await on([maya("9999")]);
      await admin.query("UPDATE social_accounts SET portfolio_public = false WHERE account_id = $1", [mayaId]);
      const hidden = await readAll(true);
      assert.deepEqual([hidden.leaderboard.wallets, hidden.profile.wallets, hidden.levels.levels!.smart.wallets], [[], [], 0]);
      assert.deepEqual(hidden.wallet.wallets.map((w) => [w.callsign, w.smart]), [[null, false]]);
      // Ranked on its own (a lone wallet), the same wallet carries its own tag: it tells nothing about an account.
      await on([{ entity: activityWallets.private, entity_kind: "wallet", realized_usd: "9999", wallets: [activityWallets.private], as_of_ms: asOf }]);
      assert.deepEqual((await readWallet()).wallets.map((w) => [w.callsign, w.smart]), [[null, true]]);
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
      assert.deepEqual(smartOf(untagged), { leaderboard: [], profile: [false, false], trades: [false], chart: 0, levels: 0 });
      for (const page of Object.values(untagged)) assert.deepEqual(page.smartRule, { basis: "realized", cutoff: 7 });
      const labelReported = metrics().at(-1)!;
      assert.deepEqual([labelReported.surface, labelReported.outcome, labelReported.reason], ["smart_money", "infra", undefined]);
      const tagged = await labelled([...fillers(10), { ...maya("50"), smart_money: true }]);
      assert.deepEqual(smartOf(tagged), { leaderboard: [true, true], profile: [true, true], trades: [true], chart: 3, levels: 1 });
      for (const page of Object.values(tagged)) assert.deepEqual(page.smartRule, { basis: "realized", cutoff: SMART_MONEY_RANK_CUTOFF });
      // The label obeys the same privacy rule in a wallet's own read.
      await admin.query("UPDATE social_accounts SET portfolio_public = false WHERE account_id = $1", [mayaId]);
      assert.deepEqual((await readWallet()).wallets.map((w) => [w.callsign, w.smart]), [[null, false]]);
      await admin.query("UPDATE social_accounts SET portfolio_public = true WHERE account_id = $1", [mayaId]);

      // A replica without the grant: Smart Money's read fails there and serves the worker's rule; the board,
      // which probes and reads on the primary, stays on blast-infra's ranking.
      await admin.query("REVOKE SELECT ON chain_read_v1.account_pnl_rank_wallets FROM blast_replica");
      resetAccountPnlRankProbe();
      assert.deepEqual(await readAll(true), off);
      const denied = metrics().at(-1)!;
      assert.deepEqual([denied.surface, denied.outcome, denied.reason], ["smart_money", "fallback", "no_privilege"]);
      assert.equal(await accountPnlRankAvailable(primary, "board", now), null);
      await admin.query("GRANT SELECT ON chain_read_v1.account_pnl_rank_wallets TO blast_replica");

      // The label columns vanish under the cached probe (the read fails with 42703): our copy of the rule
      // serves, not the worker's.
      await labelled([...fillers(10), maya("50")]);
      await dropAccountPnlRank(admin);
      await createAccountPnlRank(admin);
      await seedAccountPnlRank(admin, [...fillers(10), maya("50")]);
      const ruled = await readAll(true);
      assert.deepEqual(smartOf(ruled), { leaderboard: [], profile: [false, false], trades: [false], chart: 0, levels: 0 });
      for (const page of Object.values(ruled)) assert.deepEqual(page.smartRule, { basis: "realized", cutoff: SMART_MONEY_RANK_CUTOFF });
      const ruleReported = metrics().at(-1)!;
      assert.deepEqual([ruleReported.surface, ruleReported.outcome, ruleReported.reason], ["smart_money", "infra", "rule_columns_missing"]);
    } finally {
      resetAccountPnlRankProbe();
      await fixture.close();
    }
  },
);
