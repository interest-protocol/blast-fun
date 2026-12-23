import assert from "node:assert/strict";
import test from "node:test";
import { createPool, createRuntimePool } from "@blast/core/modules/database/pool.ts";
import { autocommitReader } from "@blast/core/modules/database/transaction.ts";
import { seedChainRead } from "../../../../../../core/test/fixtures/modules/database/chain-read-rows.ts";
import { urlAs } from "../../../../../../core/test/fixtures/modules/database/role-fixtures.ts";
import { freshTestDatabase } from "../../../../../../core/test/fixtures/modules/database/template.ts";
import { scannerSignals } from "./signals.ts";

const skip = process.env.MISSION_CONTROL_TEST_DATABASE_URL ? false : "MISSION_CONTROL_TEST_DATABASE_URL is not set";
const POOL = { connectionTimeoutMs: 5_000, idleInTransactionMs: 5_000, idleTimeoutMs: 1_000, lockTimeoutMs: 2_000, max: 2, statementTimeoutMs: 10_000 };
const QUOTE = "0x2::sui::SUI";
const hex = (digit: string) => `0x${digit.repeat(64)}`;
const coinOf = (digit: string) => `${hex(digit)}::a::A`;

test("a coin whose fee cap moved: the Dev is the owner now, and the launcher's sale is said on its own", { skip }, async () => {
  const database = await freshTestDatabase();
  const admin = createPool(database.url, { max: 2 });
  const replica = createRuntimePool(urlAs(database.url, "blast_replica"), POOL, "scanner-signals");
  try {
    const launcher = hex("a"), owner = hex("b"), account = "00000000-0000-4000-8000-000000000001";
    const now = Date.now();
    await admin.query("INSERT INTO social_accounts (account_id,privy_did,callsign,display_name) VALUES ($1,'did:privy:x','maker','Maker')", [account]);
    const launch = async (digit: string, by: string, at: number, { dev = by, linked = true } = {}) => {
      const pool = `blast_curve:${hex(digit)}`;
      await admin.query(`INSERT INTO pools (pool_key,venue,coin_type,quote_type,lifecycle,created_checkpoint,created_at_ms,quote_reserve,params)
        VALUES ($1,'blast_curve',$2,$3,'live',1,$4,0,'{}')`, [pool, coinOf(digit), QUOTE, at]);
      await admin.query(`INSERT INTO coins (coin_type,decimals,launcher,creator,metadata,pool_key,created_checkpoint,created_at_ms,currency_supply,balance_0x0)
        VALUES ($1,9,$2,$2,jsonb_build_object('dev',$3::text),$4,1,$5,1000,0)`, [coinOf(digit), by, dev, pool, at]);
      if (linked) await admin.query(`INSERT INTO social_launch_drafts (draft_id,account_id,version,body,coin_type,published_launch_id,published_at)
        VALUES (gen_random_uuid(),$1,1,'{}',$2,$3,now())`, [account, coinOf(digit), hex(digit)]);
    };
    // The owner launched one coin before. It was handed the other two, which are not its launches.
    await launch("1", launcher, now - 1_000, { dev: owner });
    await launch("2", owner, now - 5_000, { linked: false });
    await launch("3", launcher, now - 6_000, { dev: owner, linked: false });
    const trade = (actor: string, kind: "trade_buy" | "trade_sell", slot: number) => ({
      activity_id: `market:${slot}`, checkpoint: 40_000, tx_slot: slot, event_slot: 0, part: 0, timestamp_ms: now - 500, digest: String(slot).repeat(44),
      kind, product: "market" as const, actor, tx_sender: actor, presale_id: null, coin_type: coinOf("1"), quote_type: QUOTE, quote_amount: "1", coin_amount: "5",
      quote_refund: null, usd_value: null, usd_price_as_of_ms: null, venue: "blast_curve" as const, participants_after: null, total_commitments_after: null, market_cap_usd: null,
    });
    await seedChainRead(admin, {
      activity: [trade(launcher, "trade_buy", 1), trade(launcher, "trade_sell", 2), trade(owner, "trade_buy", 3)],
      coin_balances: [["1", owner, "40"], ["3", owner, "20"], ["3", launcher, "700"]].map(([digit, wallet, balance]) => (
        { coin_type: coinOf(digit!), owner: wallet!, balance: balance!, updated_checkpoint: 40_000 })),
    });
    const read = (digit: string) => scannerSignals(autocommitReader(replica, "social"), {
      type: coinOf(digit), launchId: hex(digit), launched: String(now - 1_000), marketCheckpoint: 49_000, holders: 1, market: { presale_id: null },
    } as Parameters<typeof scannerSignals>[1]);
    const moved = await read("1");
    assert.deepEqual(moved && { ...moved }, { quantum: false, previous: 1, graduated: 0, bought: true, sold: false, launcherSold: true, holding: "4%" });
    const unlinked = await read("3");
    assert.deepEqual([unlinked?.quantum, unlinked?.sold, unlinked?.launcherSold, unlinked?.holding], [null, false, false, "2%"], "a coin with no draft link names its Dev too, never the launcher");
  } finally {
    await replica.end();
    await admin.end();
    await database.drop();
  }
});
