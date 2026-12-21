import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { Pool } from "pg";
import { freshTestDatabase } from "../../../../../packages/core/test/fixtures/modules/database/template.ts";
import { FIXTURE_CHECKPOINT as cp, FIXTURE_FINGERPRINT } from "../../../../../packages/core/test/fixtures/modules/database/role-fixtures.ts";
import { QSUI } from "./qsui.ts";
import { prepare, prepareLocks, type Config } from "./queue.ts";

const config: Config = { feed: "dry-run", binding: "test", fingerprint: FIXTURE_FINGERPRINT, launchpad: "0xabc" };
const skip = !process.env.MISSION_CONTROL_TEST_DATABASE_URL;

test("restricted vesting queue ignores released locks, preserves receipts and withholds private buyers", { skip }, async () => {
  const db = await freshTestDatabase();
  const admin = new Pool({ connectionString: db.url });
  const reader = new Pool({ connectionString: db.url, options: "-c role=blast_telegram" });
  const wallet = "0x" + "1".repeat(64);
  try {
    await admin.query(`CREATE VIEW chain_read_v1.launch_activity AS SELECT 1 AS placeholder;
      CREATE TABLE chain_read_v1.utility_vesting_schedules (
        schedule_id text, created_timestamp_ms bigint, created_digest text, created_checkpoint bigint,
        coin_type text, total numeric, coin_decimals smallint, coin_symbol text, coin_icon_url text,
        terms jsonb, kind text, cancel_cap_id text, creator text, status text, released numeric, refunded numeric);
      INSERT INTO coins(coin_type,decimals,pool_key,launcher,created_checkpoint,created_at_ms) VALUES ('TEST', 9,'blast_curve:${wallet}','${wallet}',${cp-2},0);
      INSERT INTO pools VALUES ('blast_curve:${wallet}','blast_curve','TEST','SUI','live',${cp-2},0,0,'{}');
      INSERT INTO watermarks SELECT 'vesting',epoch_hi_inclusive,checkpoint_hi_inclusive,tx_hi,
        timestamp_ms_hi_inclusive,${cp-2},pruner_timestamp,pruner_hi,chain_id FROM watermarks WHERE pipeline='market'
        ON CONFLICT (pipeline) DO UPDATE SET reader_lo=${cp-2},checkpoint_hi_inclusive=${cp};
      INSERT INTO chain_read_v1.utility_vesting_schedules SELECT '0x'||repeat(n::text,64),1000,repeat('A',43),${cp},
        'TEST',1000000000,9,'TEST',NULL,'{"checkpoints":[{"timestamp_ms":"2000000000000","cumulative_amount":"1000000000"}]}',
        'checkpoints',NULL,'${wallet}','active',0,0 FROM generate_series(1,3) n;
      WITH account AS (INSERT INTO social_accounts(account_id,privy_did,callsign,privacy,sharing_since)
        VALUES (gen_random_uuid(),'did:privy:locktest','locktest','public',to_timestamp(4)) RETURNING account_id)
      INSERT INTO social_account_wallets(address,account_id,verified_at) SELECT '${wallet}',account_id,to_timestamp(5) FROM account`);
    for (const script of ["telegram-reader", "telegram-vesting"]) {
      await admin.query(await readFile(new URL(`../../../scripts/${script}.sql`, import.meta.url), "utf8"));
    }
    const buyer = async (ms: number) => (await reader.query("SELECT public.telegram_buyer($1,$2) AS name", [wallet, ms])).rows[0].name;
    await assert.rejects(reader.query("SELECT * FROM social_accounts"), { code: "42501" });
    assert.equal(await buyer(4500), null);
    assert.equal(await buyer(6000), "locktest");
    await admin.query("UPDATE social_accounts SET privacy='private', sharing_since=NULL WHERE callsign='locktest'");
    assert.equal(await buyer(6000), null);

    const now = Date.now();
    const qsui: Config = { ...config, feed: "qsui-live", binding: "qsui" };
    await prepare(reader, qsui, now);
    await admin.query("UPDATE telegram_feeds SET vesting_checkpoint=$1 WHERE feed='qsui-live'", [cp - 1]);
    assert.equal(await prepareLocks(reader, qsui), true);
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM telegram_posts WHERE feed='qsui-live'")).rows[0].n, 0);
    await prepare(reader, config, now);
    await prepareLocks(reader, config);
    const count = async () => (await admin.query("SELECT count(*)::int AS n FROM telegram_posts")).rows[0].n;
    assert.equal(await count(), 0);
    for (let i = 0; i < 2; i++) {
      await admin.query("UPDATE telegram_feeds SET vesting_checkpoint=$1 WHERE feed='dry-run'", [cp - 1]);
      assert.equal(await prepareLocks(reader, config), true);
      assert.equal(await count(), 3);
    }
    assert.equal((await prepare(reader, config, now, false)).claim, undefined);
    await admin.query("UPDATE chain_read_v1.utility_vesting_schedules SET released=1 WHERE schedule_id=$1", [wallet]);
    // A fully unlocked but unclaimed schedule is still active on chain.
    await admin.query("UPDATE telegram_posts SET post=jsonb_set(post,'{lock,finalMs}',to_jsonb($1::text)) WHERE source=$2",
      [String(now), "vesting:0x" + "3".repeat(64)]);
    const claim = (await prepare(reader, config, now, true)).claim;
    assert.equal(claim?.posts.length, 1);
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM telegram_posts WHERE status='superseded'")).rows[0].n, 2);
    assert.equal(claim?.posts[0]?.lock?.dev, true);
    assert.equal(claim?.posts[0]?.source, "vesting:0x" + "2".repeat(64));
    assert.equal((await admin.query("SELECT status FROM telegram_posts WHERE source=$1", ["vesting:" + wallet])).rows[0].status, "superseded");
    await admin.query(`INSERT INTO pools VALUES ('blast_curve:${QSUI.launch}','blast_curve','${QSUI.coinType}','SUI','live',${cp-2},0,0,'{}');
      UPDATE chain_read_v1.utility_vesting_schedules SET coin_type='${QSUI.coinType}',coin_symbol='QSUI'
        WHERE schedule_id='0x'||repeat('2',64);
      UPDATE telegram_feeds SET vesting_checkpoint=${cp-1} WHERE feed='qsui-live'`);
    assert.equal(await prepareLocks(reader, qsui), true);
    const locks = (await prepare(reader, qsui, now, true)).claim?.posts;
    assert.deepEqual(locks?.map(p => p.launch), [QSUI.launch]);
  } finally {
    await reader.end();
    await admin.end();
    await db.drop();
  }
});
