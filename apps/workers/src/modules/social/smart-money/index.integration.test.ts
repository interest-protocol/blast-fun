import assert from "node:assert/strict";
import test from "node:test";
import { createPool } from "@blast/core/modules/database/pool.ts";
import { autocommitReader, withTransaction } from "@blast/core/modules/database/transaction.ts";
import { parseSmartMoney, readSmartMoney } from "@blast/server/modules/social/home/smart-money.ts";
import { freshTestDatabase } from "../../../../../../packages/core/test/fixtures/modules/database/template.ts";
import { urlAs } from "../../../../../../packages/core/test/fixtures/modules/database/role-fixtures.ts";
import { smartMoneyStep } from "./index.ts";

const hex = (n: number) => "0x" + n.toString(16).padStart(64, "0");
const coin = hex(1) + "::meme::MEME";
const wallet = hex(2);
const second = hex(3) + "::test::TEST";

test(
  "the watcher resumes across pages and the replica serves only reconciled, eligible wallets",
  {
    skip: !process.env.MISSION_CONTROL_TEST_DATABASE_URL,
  },
  async () => {
    const database = await freshTestDatabase();
    const admin = createPool(database.url, { max: 1 });
    const watcher = createPool(urlAs(database.url, "blast_watcher"), { max: 1 });
    const replica = createPool(urlAs(database.url, "blast_replica"), { max: 1 });
    const primary = createPool(urlAs(database.url, "blast_web"), { max: 1 });
    const now = Date.now();
    const run = (checkpoint = 900) =>
      withTransaction(watcher, (tx) =>
        smartMoneyStep.run(
          tx.forModule("social"),
          { pipeline: "market", checkpoint, timestampMs: now },
          { now: () => now },
        ),
      );
    const read = (params: Record<string, string>) =>
      readSmartMoney(
        autocommitReader(replica, "social"),
        autocommitReader(primary, "social"),
        parseSmartMoney(new URLSearchParams(params)),
      );
    try {
      await admin.query("UPDATE watermarks SET checkpoint_hi_inclusive=901");
      // An excluded presale has an opening commitment, but no public sale token.
      await admin.query(
        `INSERT INTO blast_infra_fixture.activity
        (checkpoint,tx_slot,event_slot,part,timestamp_ms,digest,kind,product,actor,tx_sender,presale_id,quote_type,quote_amount)
        VALUES (1,0,0,0,0,'','pnl_opening_commitment','presale',$1,$1,'excluded','SUI',0)`,
        [wallet],
      );
      await admin.query("UPDATE coins SET coin_type=$1", [coin]);
      await admin.query("UPDATE pools SET coin_type=$1, lifecycle='migrated'", [coin]);
      await admin.query(
        `INSERT INTO blast_infra_fixture.activity
      (checkpoint, tx_slot, event_slot, part, timestamp_ms, digest, kind, product, actor, tx_sender,
       coin_type, quote_type, quote_amount, coin_amount, venue, usd_value)
      SELECT 900, n, 0, 0, $1::bigint, 'tx'||n, CASE WHEN n=1001 THEN 'trade_sell' ELSE 'trade_buy' END,
        'market', $2, $2, $3, 'SUI', 100, CASE WHEN n=1001 THEN 1000 ELSE 1 END,
        CASE WHEN n=1001 THEN 'cetus' ELSE 'blast_curve' END, CASE WHEN n=1001 THEN 1100 ELSE 1 END
      FROM generate_series(1,1001) n`,
        [now, wallet, coin],
      );
      await assert.rejects(read({ wallet }));
      await run();
      await assert.rejects(read({ wallet }));
      await run();
      await run();
      const card = await read({ wallet });
      assert.equal(card.trades.length, 1);
      assert.equal(card.trades[0]!.profitUsd, "100");
      assert.equal(card.trades[0]!.costUsd, "1000");
      assert.equal(card.trades[0]!.returnPct, "10.0000");
      assert.equal(card.wallets[0]!.smart, true);
      assert.equal(card.wallets[0]!.buys, 1000);
      const chart = { coin, from_ms: String(now - 1), to_ms: String(now + 1) };
      const markers = await read(chart);
      assert.equal(markers.trades.length, 300);
      const more = await read({ ...chart, before: markers.next! });
      assert.equal(new Set([...more.trades, ...markers.trades].map((t) => t.position)).size, 600);
      const tags = { positions: "900:1001:0:0,900:1:0:0" };
      assert.deepEqual(
        (await read(tags)).trades.map((t) => t.side),
        ["sell", "buy"],
      );
      await admin.query("INSERT INTO blast_infra_fixture.coin_balances VALUES ($1,$2,3,900)", [coin, wallet]);
      assert.equal((await read({ wallet })).wallets[0]!.realizedUsd, null);
      assert.equal((await read(chart)).trades.length, 0);
      await admin.query("DELETE FROM blast_infra_fixture.coin_balances");
      await admin.query("INSERT INTO blast_infra_fixture.coin_unavailable (coin_type,scope) VALUES ($1,'balances')", [
        coin,
      ]);
      assert.deepEqual((await read({ wallet })).trades, []);
      assert.equal((await read({ wallet })).wallets[0]!.smart, false);
      await admin.query("DELETE FROM blast_infra_fixture.coin_unavailable");
      await admin.query(
        `INSERT INTO blast_infra_fixture.activity
      (checkpoint, tx_slot, event_slot, part, timestamp_ms, digest, kind, product, actor, tx_sender,
       coin_type, quote_type, quote_amount, coin_amount, venue, usd_value)
      VALUES (901,0,0,0,$1,'buy','trade_buy','market',$2,$2,$3,'SUI',1,10,'blast_curve',200),
             (901,1,0,0,$1,'sell','trade_sell','market',$2,$2,$3,'SUI',1,10,'blast_curve',50)`,
        [now, wallet, second],
      );
      assert.deepEqual(
        (await read(tags)).trades,
        [],
        "newer fills invalidate the stale score even at unchanged balances",
      );
      await assert.rejects(read({ positions: "901:0:0:0" }));
      await admin.query(
        "INSERT INTO coins(coin_type,decimals,launcher,pool_key,created_checkpoint,created_at_ms) VALUES($1,9,'0x1','blast_curve:0x2',900,1)",
        [second],
      );
      await run(901);
      assert.equal((await read({ wallet })).wallets[0]!.smart, true, "unrelated pools excluded");
      await admin.query("INSERT INTO pools VALUES ('blast_curve:0x2','blast_curve',$1,'SUI','live',900,1,0,NULL)", [
        second,
      ]);
      const losing = await read({ wallet });
      assert.equal(losing.wallets[0]!.realizedUsd, "-50");
      assert.equal(losing.wallets[0]!.smart, false);
      assert.equal(losing.wallets[0]!.losses, 1);
      assert.equal((await read({ wallet, outcome: "loss" })).trades[0]!.profitUsd, "-150");
      assert.equal((await read({ wallet, outcome: "all" })).trades.length, 2);
      assert.deepEqual((await read({ leaderboard: "1" })).wallets, []);
      assert.equal(losing.trades.length, 1, "winning cards survive a net loss");
      await admin.query("INSERT INTO presale_embedded_wallets (privy_did,address) VALUES ('did:privy:unknown',$1)", [
        wallet,
      ]);
      assert.deepEqual((await read(tags)).trades.map((t) => [t.side, t.callsign]), [["sell", null], ["buy", null]], "an unnamed wallet's fills are listed");

      // The final token balance alone cannot see both transfers.
      const moved = hex(4);
      await admin.query("UPDATE watermarks SET checkpoint_hi_inclusive=905");
      await admin.query(
        `INSERT INTO blast_infra_fixture.activity
        (checkpoint,tx_slot,event_slot,part,timestamp_ms,digest,kind,product,actor,tx_sender,coin_type,
         quote_type,quote_amount,coin_amount,venue,usd_value)
        VALUES (902,1,0,0,$1,'in','trade_buy','market',$2,$2,$3,'SUI',1,10,'blast_curve',10),
               (905,1,0,0,$1,'out','trade_sell','market',$2,$2,$3,'SUI',1,10,'cetus',100)`,
        [now, moved, coin],
      );
      await admin.query(
        `INSERT INTO blast_infra_fixture.balance_integrals VALUES
        ($1,$2,902,1,10),($1,$2,903,1,0),($1,$2,904,1,10),($1,$2,905,1,0)`,
        [coin, moved],
      );
      await run(905);
      const unverified = await read({ wallet: moved });
      assert.deepEqual(unverified.trades, []);
      assert.equal(unverified.wallets[0]!.realizedUsd, null);
      assert.equal(unverified.wallets[0]!.smart, false);

      await admin.query("UPDATE watermarks SET checkpoint_hi_inclusive=906");
      await admin.query(
        `INSERT INTO blast_infra_fixture.activity
        (checkpoint,tx_slot,event_slot,part,timestamp_ms,digest,kind,product,actor,tx_sender,coin_type,
         quote_type,quote_amount,coin_amount,venue,usd_value)
        VALUES (906,1,0,0,$1,'missing','trade_sell','market',$2,$2,$3,'SUI',1,NULL,'cetus',100)`,
        [now, hex(5), coin],
      );
      await run(906);
      const unknown = await read({ positions: "906:1:0:0" });
      assert.equal(unknown.checkpoint, "906");
      assert.equal(unknown.trades[0]!.amount, null);
      assert.equal(unknown.trades[0]!.costUsd, null);
      assert.equal(unknown.trades[0]!.profitUsd, null);
      assert.equal(unknown.trades[0]!.smart, false);
    } finally {
      await Promise.all([admin.end(), watcher.end(), replica.end(), primary.end()]);
      await database.drop();
    }
  },
);
