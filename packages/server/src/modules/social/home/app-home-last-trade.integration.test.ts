import assert from "node:assert/strict";
import test from "node:test";

import { createPool } from "@blast/core/modules/database/pool.ts";
import { autocommitReader } from "@blast/core/modules/database/transaction.ts";
import { APP_HOME_LAST_TRADE_SCAN, readAppHomeDetails } from "@blast/server/modules/social/home/app-home.ts";
import { seedChainRead, type ChainActivityRow } from "../../../../../core/test/fixtures/modules/database/chain-read-rows.ts";
import { urlAs } from "../../../../../core/test/fixtures/modules/database/role-fixtures.ts";
import { freshTestDatabase } from "../../../../../core/test/fixtures/modules/database/template.ts";

const coinType = (digit: string) => `0x${digit.repeat(64)}::coin::COIN`;
const SUI = `0x${"0".repeat(63)}2::sui::SUI`;
const HOUR = 3_600_000;
const AT = 1_764_800_000_000;
const CHECKPOINT = 9_000;

const wallet = `0x${"a".repeat(64)}`;
let slot = 0;
const trade = (coin: string, kind: "trade_buy" | "trade_sell", usd: string | null, ago: number, checkpoint = 8_000): ChainActivityRow => ({
  checkpoint, tx_slot: slot += 1, event_slot: 0, part: 0, timestamp_ms: AT - ago, digest: `digest${slot}`, kind, product: "launchpad",
  actor: wallet, tx_sender: wallet, presale_id: null, coin_type: coin, quote_type: SUI, quote_amount: "1", coin_amount: "1", quote_refund: null,
  usd_value: usd, usd_price_as_of_ms: null, venue: "blast_curve", participants_after: null, total_commitments_after: null,
});

test("each coin's last real trade: its side, dollars and time, on the curve or in its pool", async (t) => {
  const database = await freshTestDatabase();
  const admin = createPool(database.url, { max: 1 });
  const replica = createPool(urlAs(database.url, "blast_replica"), { max: 1 });
  t.after(async () => {
    await Promise.all([admin.end(), replica.end()]);
    await database.drop();
  });
  const [sold, dusty, pooled, unpriced, never, churned] = ["b", "c", "d", "e", "f", "9"].map(coinType) as [string, string, string, string, string, string];
  await seedChainRead(admin, { activity: [
    trade(sold, "trade_buy", "12.5", 50 * HOUR), trade(sold, "trade_sell", "9.129", 48 * HOUR),
    trade(sold, "trade_buy", "0.004", 2 * HOUR),
    trade(sold, "trade_buy", "77", HOUR, CHECKPOINT + 1),
    trade(dusty, "trade_buy", "5", 90 * HOUR), ...Array.from({ length: APP_HOME_LAST_TRADE_SCAN }, (_, i) => trade(dusty, "trade_sell", "0.001", (i + 1) * 60_000)),
    trade(pooled, "trade_buy", "400", 80 * HOUR),
    trade(unpriced, "trade_sell", null, 3 * HOUR), trade(churned, "trade_buy", "60", 80 * HOUR),
  ] });
  await admin.query(`INSERT INTO blast_infra_fixture.dex_swap_volume VALUES
    (8000, 1, 0, $2, 'cetus', '0x1', $1, $3, 1, 31.4), (8000, 2, 0, $4, 'bluefin', '0x1', $1, $3, 1, 0.002)`,
  [pooled, AT - 30 * HOUR, SUI, AT - HOUR]);
  await admin.query(`INSERT INTO blast_infra_fixture.dex_swap_volume
    SELECT 8000, 100 + i, 0, $2::bigint - i * 60000, 'cetus', '0x2', $1, $3, 1, 0.001 FROM generate_series(1, ${APP_HOME_LAST_TRADE_SCAN}) i`, [churned, AT, SUI]);
  const coins = [sold, dusty, pooled, unpriced, never].map((coin_type) => ({ coin_type, launch_id: null, presale_id: null }));
  const db = autocommitReader(replica, "social");
  const lastTrades = async (kinds: readonly string[], swaps?: "sided" | "unsided") => {
    const details = await readAppHomeDetails({ replica: db, primary: db }, coins, { kinds, marketCheckpoint: CHECKPOINT, swaps });
    return coins.map(({ coin_type }) => details.get(coin_type)?.lastTrade);
  };
  const both = ["trade_buy", "trade_sell"];
  const sale = { side: "sell", usd: "9.13", at_ms: AT - 48 * HOUR };
  const noPrice = { side: "sell", usd: null, at_ms: AT - 3 * HOUR };

  assert.deepEqual(await lastTrades(both, "unsided"), [
    sale, undefined, { side: null, usd: "31.40", at_ms: AT - 30 * HOUR }, noPrice, undefined,
  ], "a tiny trade, one past the checkpoint and a coin of only tiny trades are left out; a newer pool swap wins");
  const curveBuy = { side: "buy", usd: "400.00", at_ms: AT - 80 * HOUR };
  assert.deepEqual(await lastTrades(both), [sale, undefined, curveBuy, noPrice, undefined], "without a swap source the tape answers");
  assert.deepEqual(await lastTrades(["trade_buy"], "unsided"), [{ side: "buy", usd: "12.50", at_ms: AT - 50 * HOUR }, { side: "buy", usd: "5.00", at_ms: AT - 90 * HOUR }, curveBuy, undefined, undefined], "one side alone never brings a swap");
  assert.deepEqual(await lastTrades([]), Array(5).fill(undefined));

  const churn = [{ coin_type: churned, launch_id: null, presale_id: null }];
  const read = async (replica: typeof db, swaps?: "unsided") => (await readAppHomeDetails({ replica, primary: db }, churn, { kinds: both, marketCheckpoint: CHECKPOINT, swaps })).get(churned);
  assert.equal((await read(db))?.lastTrade?.usd, "60.00");
  assert.equal((await read(db, "unsided"))?.lastTrade, undefined, "a pool of tiny swaps may hide a later real one, so the old curve trade is not called the last");
  const failing = { ...db, read: ((sql: string, values: never) => sql.includes("dex_swap_volume") ? Promise.reject(new Error("no swaps")) : db.read(sql, values)) as typeof db.read };
  const without = await read(failing, "unsided");
  assert.deepEqual([without?.lastTrade, without?.lastTradeMs], [undefined, AT - 80 * HOUR], "a failed swap read costs that figure, never the board");

  // One millisecond holds both trades of each pair, and the rows go in with the later one first.
  const [curve, pool, mixed, swapFirst] = ["1", "3", "4", "5"].map(coinType) as [string, string, string, string];
  await seedChainRead(admin, { activity: [
    { ...trade(curve, "trade_sell", "2", HOUR), tx_slot: 902 }, { ...trade(curve, "trade_buy", "1", HOUR), tx_slot: 901 },
    { ...trade(mixed, "trade_buy", "3", HOUR), tx_slot: 903 }, { ...trade(swapFirst, "trade_buy", "6", HOUR), tx_slot: 906 },
  ] });
  await admin.query(`INSERT INTO blast_infra_fixture.dex_swap_volume VALUES
    (8000, 904, 2, $5, 'cetus', '0x3', $1, $4, 1, 4), (8000, 904, 1, $5, 'cetus', '0x3', $1, $4, 1, 5),
    (8000, 904, 3, $5, 'cetus', '0x4', $2, $4, 1, 7), (8000, 905, 0, $5, 'cetus', '0x5', $3, $4, 1, 8)`, [pool, mixed, swapFirst, SUI, AT - HOUR]);
  const tied = await readAppHomeDetails({ replica: db, primary: db }, [curve, pool, mixed, swapFirst].map((coin_type) => ({ coin_type, launch_id: null, presale_id: null })), { kinds: both, marketCheckpoint: CHECKPOINT, swaps: "unsided" });
  assert.deepEqual([curve, pool, mixed, swapFirst].map((coin) => tied.get(coin)?.lastTrade?.usd), ["2.00", "4.00", "7.00", "6.00"], "trades of one millisecond go by their place on the chain, on the curve, in a pool and between the two");
  assert.deepEqual(Object.keys(tied.get(curve)!.lastTrade!).toSorted(), ["at_ms", "side", "usd"]);

  await admin.query(`ALTER TABLE blast_infra_fixture.dex_swap_volume ADD COLUMN trade_side text;
    CREATE OR REPLACE VIEW chain_read_v1.dex_swap_volume AS SELECT * FROM blast_infra_fixture.dex_swap_volume;
    UPDATE blast_infra_fixture.dex_swap_volume SET trade_side = 'sell'`);
  assert.deepEqual((await lastTrades(both, "sided"))[2], { side: "sell", usd: "31.40", at_ms: AT - 30 * HOUR });
});
