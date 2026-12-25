import assert from "node:assert/strict";
import test from "node:test";
import { autocommitReader, withTransaction } from "@blast/core/modules/database/transaction.ts";
import { parseSmartMoney, readSmartMoney } from "./smart-money.ts";
import { CREATE_TEST_SUI_QUOTE_TYPE } from "@blast/core/modules/social/contracts/create.ts";
import { SMART_MONEY_PATH, type SmartMoneySale } from "@blast/core/modules/social/contracts/smart-money.ts";
import { seedChainRead } from "../../../../../core/test/fixtures/modules/database/chain-read-rows.ts";
import { testClient } from "../../../../../core/test/fixtures/lib/web-security/client-address.ts";
import {
  createActivityStreamFixture,
  activityWallets,
  activityOrigin,
  activityAssets,
  activityRow,
  hex,
} from "../../../../test/fixtures/workspace/activity-stream-fixture.ts";

const databaseUrl = process.env.MISSION_CONTROL_TEST_DATABASE_URL;

test(
  "Smart Money only publishes migrated presale cards, names and cursors to eligible public readers",
  { skip: !databaseUrl },
  async () => {
    const fixture = await createActivityStreamFixture(databaseUrl!, Date.now());
    const { admin, now } = fixture;
    const request = (query: string, trading = true) =>
      fixture.routes(trading).SMART_MONEY(
        new Request(activityOrigin + SMART_MONEY_PATH + "?" + query, {
          headers: { "x-forwarded-for": "203.0.113.94" },
        }),
        testClient("203.0.113.94"),
      );
    const read = async (query = "callsign=maya") => {
      const response = await request(query);
      assert.equal(response.status, 200);
      return response.json();
    };
    try {
      assert.equal((await request("callsign=maya")).status, 503);
      assert.equal((await request("callsign=maya", false)).status, 404);
      for (const bad of [
        "",
        "positions=malformed",
        "leaderboard=0",
        "levels=1",
        "coin=" + encodeURIComponent(activityAssets.coin) + "&levels=1",
        "leaderboard=1&wallet=bad",
        "callsign=maya&outcome=bad",
        "wallet=0x1",
        "callsign=maya&coin=x",
        "wallet=" + activityWallets.public + "&coin=" + encodeURIComponent(activityAssets.coin),
        "callsign=maya&before=999",
        "positions=1:1:1:0&positions=2:2:2:2",
      ]) {
        assert.equal((await request(bad)).status, 400);
      }
      await admin.query(
        `INSERT INTO social_worker_state(name,value,updated_at)
      SELECT 'smart-money',jsonb_build_object('ready',true,'first','1','deployment',deployment_fingerprint,
        'after',ARRAY['1000'],'asOfMs',$1::bigint),now() FROM chain_read_v1.watermark`,
        [now],
      );
      await admin.query("UPDATE social_accounts SET portfolio_public=true");
      await admin.query(
        `INSERT INTO social_smart_positions
      SELECT w,$1,$2,900,0,true,0,0,false,31e18,0,0,false,1,31,31,0 FROM unnest($3::text[]) w`,
        [activityAssets.coin, now - 120000, [activityWallets.public, activityWallets.private, activityWallets.late]],
      );
      await admin.query(
        `INSERT INTO social_smart_trades
      SELECT '900:'||n||':0:0', ARRAY[900,n,0,0],$1,$2,$3,'tx','bluefin','sell',10,'SUI',20,2,1e18,1e18
      FROM generate_series(1,31) n`,
        [activityWallets.public, activityAssets.coin, now - 120000],
      );
      assert.deepEqual((await read()).trades, []);
      await admin.query("UPDATE blast_infra_fixture.presales SET lifecycle='migrated'");
      const page = await read();
      assert.equal(page.wallets[0].wallet, null);
      assert.equal(page.publicWallets, undefined);
      assert.equal(page.accountWallets, undefined);
      assert.deepEqual((await read("callsign=maya&outcome=all")).publicWallets, [activityWallets.public]);
      // One coin's sales, for an opened coin of the leaderboard: none of another coin's, and no wallet named.
      const ofCoin = (coin: string) => read("callsign=maya&outcome=all&coin=" + coin);
      const own = await ofCoin(activityAssets.coin);
      assert.deepEqual([own.trades.length, own.publicWallets, own.accountWallets], [30, undefined, undefined]);
      const rest = await ofCoin(activityAssets.coin + "&before=" + own.next);
      assert.deepEqual([rest.trades.map(({ position }: { position: string }) => position), rest.next], [["900:1:0:0"], null]);
      assert.deepEqual((await ofCoin("0x" + "9".repeat(64) + "::none::NONE")).trades, []);
      // A name the account had before finds the same wallets.
      await admin.query("INSERT INTO social_callsign_aliases (callsign, account_id) SELECT 'maya_before', account_id FROM social_accounts WHERE callsign='maya'");
      const { publicWallets, accountWallets } = await read("callsign=maya&outcome=all");
      const before = await read("callsign=maya_before&outcome=all");
      assert.deepEqual([before.publicWallets, before.accountWallets], [publicWallets, accountWallets]);
      assert.ok(accountWallets.length > 0);
      const older = await read("callsign=maya&outcome=all&before=" + page.next);
      assert.deepEqual([older.publicWallets, older.accountWallets], [undefined, undefined]);
      assert.equal(page.wallets[0].callsign, "maya");
      assert.equal(page.wallets[0].smart, true);
      // Every wallet with positive net is listed, best first; only a named one carries a callsign.
      const leaders = await read("leaderboard=1");
      assert.deepEqual(
        leaders.wallets.map((w: { wallet: string; callsign: string | null }) => [w.wallet, w.callsign]),
        [[activityWallets.public, "maya"], [activityWallets.private, null], [activityWallets.late, null]],
      );
      // One record answers the same in every mode, whichever unnamed wallet holds it: only the address differs.
      await admin.query("UPDATE social_smart_positions SET realised=CASE actor WHEN $1 THEN 30e18 ELSE 29e18 END WHERE actor=ANY($2)",
        [activityWallets.private, [activityWallets.private, activityWallets.late]]);
      const answers = async (wallet: string) => {
        const queries = ["leaderboard=1", "positions=900:40:0:0", "wallet=" + wallet, "wallet=" + wallet + "&outcome=all", "wallet=" + wallet + "&outcome=loss",
          "coin=" + encodeURIComponent(activityAssets.coin) + "&from_ms=" + (now - 180000) + "&to_ms=" + now];
        const pages = [];
        for (const query of queries) pages.push(await read(query));
        assert.equal(pages[1].trades.length, 1);
        assert.ok(pages[5].trades.some((trade: { wallet: string }) => trade.wallet === wallet));
        return JSON.stringify(pages).replaceAll(wallet, "the wallet");
      };
      const hold = async (from: string, to: string) => {
        await admin.query("UPDATE social_smart_positions SET actor=$2 WHERE actor=$1", [from, to]);
        await admin.query("UPDATE social_smart_trades SET actor=$2 WHERE actor=$1", [from, to]);
      };
      // In no link table and with no other activity (the fixture's anonymous wallet has newer trades than the cut).
      const unlinked = hex(199);
      for (const linked of [activityWallets.private, activityWallets.late]) {
        await admin.query(
          `INSERT INTO social_smart_trades
          VALUES ('900:40:0:0',ARRAY[900,40,0,0],$1,$2,$3,'tx','bluefin','sell',10,'SUI',20,2,1e18,1e18)`,
          [linked, activityAssets.coin, now - 120000],
        );
        const own = await answers(linked);
        await hold(linked, unlinked);
        assert.equal(own, await answers(unlinked));
        await hold(unlinked, linked);
        await admin.query("DELETE FROM social_smart_trades WHERE activity_id='900:40:0:0'");
      }
      assert.equal(leaders.wallets[0].wins, 31);
      assert.equal(leaders.wallets[0].losses, 0);
      assert.deepEqual(leaders.trades, []);
      const shared = await read("positions=" + page.trades[0].position);
      assert.equal(shared.trades[0].profitUsd, "1");
      assert.equal(shared.trades[0].callsign, "maya");
      assert.equal(page.trades.length, 30);
      assert.equal(page.trades[0].wallet, null);
      assert.equal((await read("callsign=maya&before=" + page.next)).trades.length, 1);
      // A wallet's own read shows its chain record whoever holds it (2026-12-18): a private or not yet
      // sharing account's wallet reads as nobody's, with no callsign or avatar.
      for (const wallet of [activityWallets.private, activityWallets.late]) {
        const own = await read("wallet=" + wallet);
        assert.ok([...own.wallets, ...own.trades].every((row) => row.wallet === wallet && row.callsign === null && row.avatarUrl === null));
      }
      assert.ok(!("firstMs" in shared.trades[0]));
      assert.ok(!("firstMs" in leaders.wallets[0]));
      // Give Maya a second wallet and put its sale at the page boundary.
      const moveWallet = (callsign: string) => admin.query(
        "UPDATE social_account_wallets SET account_id=(SELECT account_id FROM social_accounts WHERE callsign=$1) WHERE address=$2",
        [callsign, activityWallets.private],
      );
      await moveWallet("maya");
      // A wallet that never traded is still one of the account's.
      const untraded = hex(198);
      await admin.query(
        "INSERT INTO social_account_wallets(address,account_id,verified_at) SELECT $1,account_id,now()-interval '1 day' FROM social_accounts WHERE callsign='maya'",
        [untraded],
      );
      await admin.query("UPDATE social_smart_trades SET actor=$1 WHERE activity_id='900:2:0:0'", [activityWallets.private]);
      // Freeze the read-side snapshot while the owner revokes sharing on the primary.
      await withTransaction(
        fixture.replica,
        async (tx) => {
          const stale = tx.forModule("social");
          const primary = autocommitReader(fixture.web, "social");
          const fromSnapshot = (q: string) => readSmartMoney(stale, primary, parseSmartMoney(new URLSearchParams(q)));
          const both = await fromSnapshot("callsign=maya");
          assert.equal(both.wallets.length, 2);
          const publicWallets = async () => (await fromSnapshot("callsign=maya&outcome=all")).publicWallets;
          const accountWallets = async (callsign = "maya") => (await fromSnapshot(`callsign=${callsign}&outcome=all`)).accountWallets;
          assert.deepEqual(await publicWallets(), [activityWallets.public, activityWallets.private].sort());
          assert.deepEqual(await accountWallets(), [activityWallets.public, activityWallets.private, untraded].sort());
          assert.ok(both.next?.endsWith(",900:2:0:0"));
          await moveWallet("private");
          const partial = await fromSnapshot("callsign=maya");
          assert.equal(partial.wallets.length, 1);
          assert.deepEqual(await publicWallets(), [activityWallets.public]);
          assert.deepEqual(await accountWallets(), [activityWallets.public, untraded].sort());
          // An account that began sharing after its trades has no score, yet its wallet is public now.
          assert.deepEqual(await accountWallets("late"), [activityWallets.late]);
          // Neither a private account nor a link dated ahead names a wallet.
          assert.deepEqual(await accountWallets("private"), []);
          const link = (date: string) => admin.query(`UPDATE social_account_wallets SET verified_at=${date} WHERE address=$1`, [untraded]);
          await link("now()+interval '1 day'");
          assert.deepEqual(await accountWallets(), [activityWallets.public]);
          await link("now()-interval '1 day'");
          assert.equal(partial.trades.length, 29);
          assert.equal(partial.next, null);
          const named = (rows: readonly { callsign: string | null }[]) => rows.filter((row) => row.callsign !== null).length;
          const board = await fromSnapshot("leaderboard=1");
          assert.deepEqual([board.wallets.length, named(board.wallets)], [3, 1]);
          const sale = await fromSnapshot("positions=900:2:0:0");
          assert.deepEqual(sale.trades.map((trade) => [trade.wallet, trade.callsign]), [[activityWallets.private, null]]);
          await admin.query("UPDATE social_accounts SET portfolio_public=false");
          assert.deepEqual(await publicWallets(), []);
          assert.deepEqual(await accountWallets(), []);
          assert.equal((await stale.read("SELECT 1 FROM social_accounts WHERE portfolio_public LIMIT 1")).rows.length, 1);
          const revoked = await fromSnapshot("callsign=maya");
          assert.deepEqual([revoked.wallets, revoked.trades, revoked.next], [[], [], null]);
          // Every other read keeps the wallets' records and drops only the name.
          for (const [q, wallets, trades] of [["leaderboard=1", 3, 0], ["positions=900:1:0:0", 0, 1]] as const) {
            const page = await fromSnapshot(q);
            assert.deepEqual([page.wallets.length, page.trades.length], [wallets, trades], q);
            assert.ok([...page.wallets, ...page.trades].every((row) => row.callsign === null && row.avatarUrl === null), q);
          }
          const own = await fromSnapshot("wallet=" + activityWallets.public);
          assert.ok(own.trades.length > 0);
          assert.ok([...own.wallets, ...own.trades].every((row) => row.callsign === null && row.avatarUrl === null));
        },
        { isolationLevel: "REPEATABLE READ" },
      );
      const unnamed = await read("wallet=" + activityWallets.public);
      assert.ok(unnamed.trades.length > 0);
      assert.ok(unnamed.trades.every((row: { callsign: string | null }) => row.callsign === null));
      for (const row of [...(await read("leaderboard=1")).wallets, ...(await read("positions=900:1:0:0")).trades]) assert.equal(row.callsign, null);
      await admin.query("UPDATE social_accounts SET portfolio_public=true");
      // One sale with the trades behind it: a closed round before it, a presale claim and a buy.
      const fill = (checkpoint: number, patch: object) => activityRow(now, 0, {
        checkpoint, timestamp_ms: now - 200_000 + checkpoint, actor: activityWallets.public, tx_sender: activityWallets.public,
        coin_type: activityAssets.coin, presale_id: activityAssets.sale, ...patch,
      });
      await admin.query("DELETE FROM blast_infra_fixture.activity WHERE actor=$1", [activityWallets.public]);
      await seedChainRead(admin, { activity: [
        fill(300, { coin_amount: "500", usd_value: "5" }),
        fill(301, { kind: "trade_sell", coin_amount: "500", usd_value: "9" }),
        fill(302, { kind: "presale_commit", product: "presale", coin_type: null, coin_amount: null, quote_amount: "100", usd_value: "40" }),
        fill(303, { kind: "presale_claim", product: "presale", coin_amount: "1000", quote_amount: "0", quote_refund: "50" }),
        fill(304, { coin_amount: "1000", usd_value: "60" }),
        fill(305, { coin_type: activityAssets.standalone, presale_id: null, coin_amount: "7", usd_value: "7" }),
        fill(306, { kind: "trade_sell", coin_amount: "2000", usd_value: "160" }),
        fill(307, { coin_amount: "1", usd_value: "1" }),
      ] });
      await admin.query(
        `INSERT INTO social_smart_trades VALUES ('306:0:0:0',ARRAY[306,0,0,0],$1,$2,$3,'tx','bluefin','sell',2000,'SUI',20,160,80e18,80e18)`,
        [activityWallets.public, activityAssets.coin, now - 199_694],
      );
      const story: SmartMoneySale = await read("sale=306:0:0:0");
      assert.deepEqual(story.trades.map((t) => [t.side, t.presale, t.usd, t.amount]),
        [["buy", true, "20", "1000"], ["buy", false, "60", "1000"], ["sell", false, "160", "2000"]]);
      assert.deepEqual([story.points[0]!.atMs, story.points.at(-1)!.atMs], [now - 199_697, now - 199_694]);
      assert.ok(!JSON.stringify(story).includes(activityWallets.public));
      assert.equal((await request("sale=304:0:0:0")).status, 404);
      // The profit record lists sales of positions that Smart Money does not know in full. Their cards play too.
      const known = (yes: boolean) => admin.query("UPDATE social_smart_positions SET reconciled=$2 WHERE actor=$1", [activityWallets.public, yes]);
      await known(false);
      assert.deepEqual(await read("sale=306:0:0:0"), story);
      await known(true);
      // A wallet with more trades or commitments than the read takes answers nothing, before its ledger is sorted.
      for (const checkpoint of [304, 302]) {
        await admin.query(
          `INSERT INTO blast_infra_fixture.activity SELECT (jsonb_populate_record(a, jsonb_build_object('checkpoint',400,'tx_slot',n))).*
          FROM blast_infra_fixture.activity a, generate_series(1,10000) n WHERE a.actor=$1 AND a.checkpoint=$2`, [activityWallets.public, checkpoint]);
        assert.equal((await request("sale=306:0:0:0")).status, 404);
        await admin.query("DELETE FROM blast_infra_fixture.activity WHERE actor=$1 AND checkpoint=400", [activityWallets.public]);
      }
      assert.equal((await request("sale=306:0:0:0")).status, 200);
      await admin.query("UPDATE blast_infra_fixture.presales SET quote_type=$1", [CREATE_TEST_SUI_QUOTE_TYPE]);
      assert.equal((await request("sale=306:0:0:0")).status, 404);
      assert.deepEqual((await read()).wallets, []);
      const unscored = await read("callsign=maya&outcome=all");
      assert.deepEqual([unscored.wallets, unscored.publicWallets, unscored.accountWallets], [[], [], [activityWallets.public, untraded].sort()]);
      await admin.query("UPDATE blast_infra_fixture.pnl_accounting_period SET first_checkpoint=2");
      assert.equal((await request("callsign=maya")).status, 503);
    } finally {
      await fixture.close();
    }
  },
);
