import assert from "node:assert/strict";
import test from "node:test";
import { autocommitReader, withTransaction } from "@blast/core/modules/database/transaction.ts";
import { parseSmartMoney, readSmartMoney } from "./smart-money.ts";
import { CREATE_TEST_SUI_QUOTE_TYPE } from "@blast/core/modules/social/contracts/create.ts";
import { SMART_MONEY_PATH } from "@blast/core/modules/social/contracts/smart-money.ts";
import { testClient } from "../../../../../core/test/fixtures/lib/web-security/client-address.ts";
import {
  createActivityStreamFixture,
  activityWallets,
  activityOrigin,
  activityAssets,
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
        "levels=1&coin=invalid",
        "coin=" + activityAssets.coin + "&levels=1&before=999",
        "coin=" + activityAssets.coin + "&levels=0",
        "leaderboard=1&wallet=bad",
        "callsign=maya&outcome=bad",
        "wallet=0x1",
        "callsign=maya&coin=x",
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
      assert.equal(page.wallets[0].callsign, "maya");
      assert.equal(page.wallets[0].smart, true);
      const leaders = await read("leaderboard=1");
      assert.deepEqual(
        leaders.wallets.map((w: { wallet: string }) => w.wallet),
        [activityWallets.public],
      );
      assert.equal(leaders.wallets[0].wins, 31);
      assert.equal(leaders.wallets[0].losses, 0);
      assert.deepEqual(leaders.trades, []);
      const study = "coin=" + encodeURIComponent(activityAssets.coin) + "&levels=1";
      const first = await read(study);
      assert.equal(first.levels.profitable, 1);
      assert.equal(first.levels.top.wallets, 1);
      assert.equal(first.levels.top.totals[0].amount, "310");
      assert.deepEqual(first.levels.top, first.levels.smart);
      assert.equal(first.levels.smart.recent.length, 31);
      assert.deepEqual(first.wallets, []);
      assert.deepEqual(first.trades, []);
      // Each recent fill names its trader as the public feed does: the same wallet, activity id and digest a tag read answers.
      const recent = first.levels.smart.recent;
      assert.ok(recent.every((fill: { wallet: string | null; position: string; digest: string }) =>
        fill.wallet === activityWallets.public && /^\d+:\d+:\d+:\d+$/.test(fill.position) && fill.digest.length > 0));
      assert.equal(new Set(recent.map((fill: { position: string }) => fill.position)).size, recent.length);
      const tagged = (await read("positions=" + recent[0].position)).trades[0];
      assert.deepEqual([tagged.position, tagged.wallet, tagged.digest], [recent[0].position, recent[0].wallet, recent[0].digest]);
      // The private and the late-linked wallet trade the coin too: the feed hides both, so neither reaches a level.
      const hiddenWallets = [activityWallets.private, activityWallets.late];
      await admin.query(
        `INSERT INTO social_smart_trades
      SELECT '901:'||n||':0:0', ARRAY[901,n,0,0],w,$1,$2,'tx','bluefin','sell',10,'SUI',20,2,1e18,1e18
      FROM unnest($3::text[]) WITH ORDINALITY AS u(w,n)`,
        [activityAssets.coin, now - 60000, hiddenWallets],
      );
      const social = autocommitReader(fixture.web, "social");
      const mixed = await readSmartMoney(social, social, parseSmartMoney(new URLSearchParams(study)));
      assert.ok(hiddenWallets.every((wallet) => !JSON.stringify(mixed).includes(wallet)));
      assert.deepEqual(mixed.levels, first.levels, "hidden fills change no count, total or recent row");
      await admin.query("DELETE FROM social_smart_trades WHERE activity_id LIKE '901:%'");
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
          assert.ok(both.next?.endsWith(",900:2:0:0"));
          await moveWallet("private");
          const partial = await fromSnapshot("callsign=maya");
          assert.equal(partial.wallets.length, 1);
          assert.equal(partial.trades.length, 29);
          assert.equal(partial.next, null);
          assert.equal((await fromSnapshot("leaderboard=1")).wallets.length, 1);
          await admin.query("UPDATE social_accounts SET portfolio_public=false");
          assert.equal((await stale.read("SELECT 1 FROM social_accounts WHERE portfolio_public LIMIT 1")).rows.length, 1);
          const denied = await fromSnapshot(study);
          assert.equal(denied.levels?.profitable, 0);
          assert.deepEqual(denied.levels?.smart.recent, []);
          assert.deepEqual(denied.levels?.top.totals, []);
          for (const q of ["leaderboard=1", "callsign=maya", "positions=900:1:0:0"]) {
            const revoked = await fromSnapshot(q);
            assert.deepEqual(revoked.wallets, []);
            assert.deepEqual(revoked.trades, []);
            assert.equal(revoked.next, null);
          }
          // The wallet's own read keeps its record and drops only the name.
          const own = await fromSnapshot("wallet=" + activityWallets.public);
          assert.ok(own.trades.length > 0);
          assert.ok([...own.wallets, ...own.trades].every((row) => row.callsign === null && row.avatarUrl === null));
        },
        { isolationLevel: "REPEATABLE READ" },
      );
      const unnamed = await read("wallet=" + activityWallets.public);
      assert.ok(unnamed.trades.length > 0);
      assert.ok(unnamed.trades.every((row: { callsign: string | null }) => row.callsign === null));
      assert.deepEqual((await read("leaderboard=1")).wallets, []);
      assert.deepEqual((await read("positions=900:1:0:0")).trades, []);
      await admin.query("UPDATE social_accounts SET portfolio_public=true");
      await checkRanks(admin, now, () => read(study));
      await admin.query("INSERT INTO blast_infra_fixture.coin_unavailable(coin_type,scope) VALUES ($1,'balances')", [activityAssets.coin]);
      assert.equal((await request(study)).status, 503);
      await admin.query("DELETE FROM blast_infra_fixture.coin_unavailable WHERE coin_type=$1", [activityAssets.coin]);
      await admin.query("UPDATE blast_infra_fixture.presales SET quote_type=$1", [CREATE_TEST_SUI_QUOTE_TYPE]);
      assert.deepEqual((await read()).wallets, []);
      await admin.query("UPDATE blast_infra_fixture.pnl_accounting_period SET first_checkpoint=2");
      assert.equal((await request("callsign=maya")).status, 503);
      assert.equal((await request(study)).status, 503);
    } finally {
      await fixture.close();
    }
  },
);

async function checkRanks(
  admin: Awaited<ReturnType<typeof createActivityStreamFixture>>["admin"],
  now: number,
  read: () => Promise<{ levels: import("@blast/core/modules/social/contracts/smart-money.ts").TraderLevels }>,
) {
  // 10 profitable, one losing and one unreconciled wallet in addition to Maya.
  // Twelve wallets have completely exited, and all still have indexed trades.
  await admin.query(
    `INSERT INTO social_smart_positions
       SELECT '0x'||lpad(to_hex(n+9800),64,'0'),$1,$2,900,0,n<>12,0,0,false,
         CASE WHEN n=11 THEN -1e18 ELSE n*1e18 END,0,0,false,1,1,1,0 FROM generate_series(1,12) n`,
    [activityAssets.coin, now - 90000],
  );
  await admin.query(
    `INSERT INTO social_smart_trades
       SELECT '901:'||n||':0:0', ARRAY[901,n,0,0],'0x'||lpad(to_hex(n+9800),64,'0'),$1,$2,'tx',
         'blast_curve','buy',n,'SUI',100+n,1,NULL,NULL FROM generate_series(1,12) n`,
    [activityAssets.coin, now - 90000],
  );
  // The runner-up on ORBIT is negative across Blast after a larger loss on a second launch.
  await admin.query("UPDATE blast_infra_fixture.presales SET sale_symbol='HIDDEN', sale_name='Hidden', sale_icon_url='https://i.blast.test/hidden.png', sale_decimals=9 WHERE presale_id=$1", [hex(13)]);
  await admin.query(
    `INSERT INTO social_smart_positions
       VALUES ($1,$2,$3,900,0,true,0,0,false,-100e18,0,0,false,1,1,0,1)`,
    [hex(9810), hex(13) + "::coin::HIDDEN", now - 90000],
  );
  const { levels } = await read();
  assert.equal(levels.profitable, 11);
  assert.equal(levels.smart.wallets, 10);
  assert.equal(levels.top.wallets, 2);
  assert.equal(levels.smart.totals.find(t => t.side === "buy")?.amount, "45");
  assert.equal(levels.top.totals.find(t => t.side === "buy")?.amount, "10");
  assert.equal(levels.top.recent[0].quoteAmount, "110");
}
