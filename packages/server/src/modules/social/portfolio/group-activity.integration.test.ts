import assert from "node:assert/strict";
import test from "node:test";

import { autocommitReader } from "@blast/core/modules/database/transaction.ts";
import { createPool, createRuntimePool } from "@blast/core/modules/database/pool.ts";
import { MemoryRateLimiter } from "@blast/core/modules/web-security/route-limits.ts";
import { groupActivitySchema, type GroupActivity } from "@blast/core/modules/social/contracts/group-activity.ts";
import { CREATE_TEST_SUI_QUOTE_TYPE } from "@blast/core/modules/social/contracts/create.ts";
import { testClient } from "../../../../../core/test/fixtures/lib/web-security/client-address.ts";
import { freshTestDatabase } from "../../../../../core/test/fixtures/modules/database/template.ts";
import { urlAs } from "../../../../../core/test/fixtures/modules/database/role-fixtures.ts";
import { createSocialRouteKit } from "../route-kit/route.ts";
import { createGroupActivityRoute } from "./group-activity.ts";

const skip = process.env.MISSION_CONTROL_TEST_DATABASE_URL ? false : "MISSION_CONTROL_TEST_DATABASE_URL is not set";
const origin = "https://blast.fun";
const poolConfig = { connectionTimeoutMs: 5_000, idleInTransactionMs: 5_000, idleTimeoutMs: 1_000, lockTimeoutMs: 2_000, max: 3, statementTimeoutMs: 5_000 };
const address = (c: string) => "0x" + c.repeat(64);
const [a, b, outsider] = [address("a"), address("b"), address("c")] as const;
const coin = address("d") + "::group::GROUP";
const quote = address("e") + "::quote::USD";
const body = { wallets: [a, b], after_checkpoint: "100", map_checkpoint: "115" };

type Fixture = {
  admin: ReturnType<typeof createPool>;
  read: (input: unknown) => Promise<GroupActivity>;
  post: (input: unknown, subject?: string) => Promise<Response>;
};

async function withRoute(check: (fixture: Fixture) => Promise<void>) {
  const database = await freshTestDatabase();
  const admin = createPool(database.url, { max: 2 });
  const replica = createRuntimePool(urlAs(database.url, "blast_replica"), poolConfig, "group-activity");
  try {
    await admin.query(`
      CREATE TABLE chain_read_v1.utility_vesting_events (checkpoint bigint,tx_slot bigint,digest text);
      GRANT SELECT ON chain_read_v1.utility_vesting_events TO blast_replica;
      INSERT INTO public.pools (pool_key,venue,coin_type,quote_type,lifecycle,created_checkpoint,created_at_ms)
        VALUES ('blast_curve:group','blast_curve','${coin}','${quote}','graduated',80,8000),
          ('blast_curve:excluded','blast_curve','${coin}2','${CREATE_TEST_SUI_QUOTE_TYPE}','graduated',90,9000);
      INSERT INTO blast_infra_fixture.checkpoint_headers(checkpoint,timestamp_ms)
        SELECT cp,cp*100 FROM generate_series(100,115) cp;
      INSERT INTO blast_infra_fixture.pnl_receipt_coverage VALUES ('${coin}',90,110);
      INSERT INTO blast_infra_fixture.activity
        (checkpoint,tx_slot,event_slot,part,timestamp_ms,digest,kind,product,actor,tx_sender,coin_type,quote_type,quote_amount,coin_amount,venue)
        VALUES (100,1,1,0,10000,'already_seen','trade_sell','market','${a}','${a}','${coin}','${quote}',50,500,'cetus'),
          (101,1,1,0,10100,'buy','trade_buy','market','${b}','${b}','${coin}','${quote}',30,300,'cetus'),
          (101,1,4294967295,1,10100,'buy','trade_sell','market','${b}','${b}','${coin}','${quote}',30,10,'cetus'),
          (102,1,1,0,10200,'sell','trade_sell','market','${b}','${b}','${coin}','${quote}',40,290,'cetus'),
          (111,1,1,0,11100,'later','trade_buy','market','${a}','${a}','${coin}','${quote}',20,50,'cetus');
      INSERT INTO blast_infra_fixture.pnl_buy_evidence VALUES (101,1,1,0,'${b}','${coin}','buy',290,'${quote}',30,NULL,1);
      INSERT INTO blast_infra_fixture.pnl_receipt_movements VALUES
        ('${b}','${coin}',101,1,10100,'buy',NULL,290,0,true),
        ('${a}','${coin}',103,1,10300,'inside','${b}',0,100,false),
        ('${b}','${coin}',103,1,10300,'inside','${a}',100,0,false),
        ('${a}','${coin}',104,1,10400,'in','${outsider}',60,0,false),
        ('${b}','${coin}',105,1,10500,'out','${outsider}',0,70,false),
        ('${a}','${coin}',106,1,10600,'ambiguous',NULL,90,0,true),
        ('${a}','${coin}',107,1,10700,'vesting','${outsider}',0,100,false),
        ('${b}','${coin}',102,1,10200,'sell','${outsider}',0,290,false);
      INSERT INTO chain_read_v1.utility_vesting_events VALUES (107,1,'vesting');
      INSERT INTO blast_infra_fixture.activity
        (checkpoint,tx_slot,event_slot,part,timestamp_ms,digest,kind,product,actor,tx_sender,coin_type,quote_type,quote_amount,coin_amount,venue)
        SELECT 109,1,2,n,10900,'multi','trade_buy','market','${a}','${a}','${coin}','${quote}',2,3,'cetus'
        FROM generate_series(1,52) n;
    `);
    const unused = () => { throw new Error("No identity or primary reads"); };
    const handler = createGroupActivityRoute(createSocialRouteKit({
      expectedOrigin: origin, verifyAccessToken: unused, accounts: { resolve: unused, resolveWallet: unused },
      limiter: new MemoryRateLimiter(), tradingVisible: () => true, primary: unused, metricSampleRate: 0,
    }), () => autocommitReader(replica, "social", { prepare: true }));
    const post = (input: unknown, subject = coin) => handler(new Request(`${origin}/api/social/coins/${encodeURIComponent(subject)}/group-activity`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input),
    }), testClient("203.0.113.9"));
    const read = async (input: unknown) => {
      const response = await post(input);
      const data: unknown = await response.json();
      assert.equal(response.status, 200, JSON.stringify(data));
      return groupActivitySchema.parse(data);
    };
    await check({ admin, read, post });
  } finally {
    await Promise.all([replica.end(), admin.end()]);
    await database.drop();
  }
}

test("a proven fee buy covers its ambiguous receipt exactly once", { skip }, async () => {
  await withRoute(async ({ admin, read }) => {
    const window = { ...body, map_checkpoint: "101" };
    const page = await read({ ...window, wallets: [b] });
    assert.equal(page.status, "covered");
    assert.equal(page.through_checkpoint, "101");
    assert.equal(page.next, null);
    assert.deepEqual(page.gaps, []);
    assert.equal(page.events.length, 1);
    const buy = page.events[0];
    assert.ok(buy?.kind === "trade_buy" && buy.settlement === "wallet");
    assert.deepEqual([buy.wallet, buy.digest, buy.coin_atoms], [b, "buy", "290"]);

    // Distinct groups avoid reusing cached responses after each mutation.
    await admin.query("UPDATE blast_infra_fixture.pnl_receipt_movements SET received=291 WHERE checkpoint=101");
    assert.deepEqual((await read(window)).gaps, ["unclassified_movements"]);
    await admin.query("UPDATE blast_infra_fixture.pnl_receipt_movements SET received=0,sent=290 WHERE checkpoint=101");
    assert.deepEqual((await read({ ...window, wallets: [b, outsider] })).gaps, ["unclassified_movements"]);
  });
});

test("a portfolio replica separates fills, mirror legs, ambiguous movements and delayed pages for exited holders", { skip }, async () => {
  await withRoute(async ({ admin, read, post }) => {
    assert.equal((await post(body, coin + "2")).status, 404);
    const quiet = await read({ ...body, wallets: [address("f")], map_checkpoint: "110" });
    assert.equal(quiet.status, "covered");
    assert.deepEqual(quiet.gaps, []);
    assert.deepEqual(quiet.events, []);
    const first = await read(body);
    assert.deepEqual(first.gaps, ["receipts_lag", "unclassified_movements"]);
    assert.equal(first.through_checkpoint, "110");
    assert.ok(first.next);
    assert.deepEqual(first.events.slice(0, 5).map((e) => [e.kind, e.coin_atoms, e.timestamp_ms]), [
      ["trade_buy", "290", "10100"], ["trade_sell", "290", "10200"], ["transfer_internal", "100", "10300"],
      ["transfer_in", "60", "10400"], ["transfer_out", "70", "10500"],
    ]);
    const bought = first.events[0];
    assert.ok(bought?.kind === "trade_buy" && bought.settlement === "wallet");
    await admin.query("UPDATE blast_infra_fixture.pnl_receipt_coverage SET through_checkpoint=115");
    const more = await read({ ...body, before: first.next });
    assert.equal(more.through_checkpoint, "110");
    assert.equal(more.next, null);
    const events = [...first.events, ...more.events];
    assert.equal(events.length, 57);
    assert.equal(new Set(events.map((e) => e.id)).size, 57);
    assert.equal(new Set(events.map((e) => e.digest)).size, 6);
    const tail = await read({ ...body, after_checkpoint: "110" });
    assert.deepEqual(tail.events.map((e) => e.digest), ["later"]);
    await admin.query("DELETE FROM blast_infra_fixture.checkpoint_headers WHERE checkpoint=115");
    const missing = await read({ ...body, after_checkpoint: "111" });
    assert.equal(missing.status, "unavailable");
    assert.deepEqual(missing.gaps, ["checkpoint_history_missing"]);
  });
});
