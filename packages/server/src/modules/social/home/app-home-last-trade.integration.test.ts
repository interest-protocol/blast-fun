import assert from "node:assert/strict";
import test from "node:test";

import { createPool } from "@blast/core/modules/database/pool.ts";
import { autocommitReader } from "@blast/core/modules/database/transaction.ts";
import { LAST_TRADE_SCAN, readLastTrades, type LastTradeBounds, type LastTradeFacts } from "@blast/server/modules/social/home/last-trade.ts";
import { seedChainRead, type ChainActivityRow } from "../../../../../core/test/fixtures/modules/database/chain-read-rows.ts";
import { urlAs } from "../../../../../core/test/fixtures/modules/database/role-fixtures.ts";
import { freshTestDatabase } from "../../../../../core/test/fixtures/modules/database/template.ts";

const coinType = (digit: string) => `0x${digit.repeat(64)}::coin::COIN`;
const SUI = `0x${"0".repeat(63)}2::sui::SUI`;
const HOUR = 3_600_000;
const AT = 1_764_800_000_000;
const CHECKPOINT = 9_000;

const wallet = `0x${"a".repeat(64)}`;
const pool = (n: number) => `0x${String(n).padStart(64, "0")}`;
const [OWN, UNRELATED] = [pool(1), pool(2)];
const BALANCE_SLOT = 4_294_967_295;
let slot = 0;
const trade = (coin: string, kind: "trade_buy" | "trade_sell", usd: string | null, ago: number, over: Partial<ChainActivityRow> = {}): ChainActivityRow => ({
  checkpoint: 8_000, tx_slot: slot += 1, event_slot: 0, part: 0, timestamp_ms: AT - ago, digest: `digest${slot}`, kind, product: "launchpad",
  actor: wallet, tx_sender: wallet, presale_id: null, coin_type: coin, quote_type: SUI, quote_amount: "1", coin_amount: "1", quote_refund: null,
  usd_value: usd, usd_price_as_of_ms: null, venue: "blast_curve", participants_after: null, total_commitments_after: null, ...over,
});
const curve = (coin_type: string): LastTradeFacts => ({
  coin_type, launch_id: pool(9), curve_lifecycle: "live", venue: "blast_curve", pool_id: pool(9), tracked_pool_only: false,
});
/** A graduate trading in `OWN`. */
const pooled = (coin_type: string): LastTradeFacts => ({ ...curve(coin_type), curve_lifecycle: "migrated", venue: "cetus", pool_id: OWN });

async function fixture(t: test.TestContext, { sided = true, coveredTo = CHECKPOINT, coveredFrom = AT - 100 * HOUR } = {}) {
  const database = await freshTestDatabase();
  const admin = createPool(database.url, { max: 1 });
  const replica = createPool(urlAs(database.url, "blast_replica"), { max: 1 });
  t.after(async () => {
    await Promise.all([admin.end(), replica.end()]);
    await database.drop();
  });
  await admin.query(`CREATE TABLE blast_infra_fixture.dex_swap_volume_coverage (checkpoint bigint NOT NULL, started_at_ms bigint NOT NULL);
    ALTER TABLE blast_infra_fixture.dex_swap_volume_coverage OWNER TO blast_indexer;
    CREATE VIEW chain_read_v1.dex_swap_volume_coverage AS SELECT * FROM blast_infra_fixture.dex_swap_volume_coverage;
    ALTER VIEW chain_read_v1.dex_swap_volume_coverage OWNER TO blast_indexer;
    GRANT SELECT ON chain_read_v1.dex_swap_volume_coverage TO blast_replica;
    ${sided ? `ALTER TABLE blast_infra_fixture.dex_swap_volume ADD COLUMN trade_side text;
    CREATE OR REPLACE VIEW chain_read_v1.dex_swap_volume AS SELECT * FROM blast_infra_fixture.dex_swap_volume;` : ""}`);
  await admin.query("INSERT INTO blast_infra_fixture.dex_swap_volume_coverage VALUES ($1, $2)", [coveredTo, coveredFrom]);
  const db = autocommitReader(replica, "social");
  const bounds: LastTradeBounds = { marketCheckpoint: CHECKPOINT, marketClockMs: AT, dexClockMs: AT, hasDexTradeSides: sided };
  return {
    seed: (activity: ChainActivityRow[]) => seedChainRead(admin, { activity }),
    swap: (coin: string, usd: number | null, ago: number, { side = "sell", poolId = OWN, tx = slot += 1, event = 0, checkpoint = 8_000 } = {}) => admin.query(
      `INSERT INTO blast_infra_fixture.dex_swap_volume (checkpoint, tx_slot, event_slot, timestamp_ms, venue, pool_id, coin_type, quote_type, quote_amount, usd_value${sided ? ", trade_side" : ""})
       VALUES ($1, $2, $3, $4, 'cetus', $5, $6, $7, 1, $8${sided ? ", $9" : ""})`, [checkpoint, tx, event, AT - ago, poolId, coin, SUI, usd, ...sided ? [side] : []]),
    lastOf: async (coin: LastTradeFacts, over: Partial<LastTradeBounds> = {}) => {
      const last = (await readLastTrades(db, [coin], { ...bounds, ...over })).get(coin.coin_type);
      return last && [last.side, last.usd, (AT - last.at_ms) / HOUR];
    },
    lastRead: (coins: readonly LastTradeFacts[], lapsed: AbortSignal) => readLastTrades(db, coins, bounds, lapsed),
    admin,
  };
}

test("a curve's last trade is its own newest one a list shows", async (t) => {
  const f = await fixture(t);
  const [sold, dusty, unpriced, routed, away, never] = ["b", "c", "d", "e", "f", "9"].map(coinType) as [string, string, string, string, string, string];
  const buy = trade(routed, "trade_buy", "4", 3 * HOUR, { quote_amount: "4", coin_amount: "100000" });
  await f.seed([
    trade(sold, "trade_buy", "12.5", 50 * HOUR), trade(sold, "trade_sell", "9.129", 48 * HOUR), trade(sold, "trade_buy", "0.004", 2 * HOUR),
    trade(sold, "trade_buy", "77", HOUR, { checkpoint: CHECKPOINT + 1 }), trade(sold, "trade_buy", "88", -HOUR),
    trade(dusty, "trade_buy", "5", 90 * HOUR), ...Array.from({ length: LAST_TRADE_SCAN }, (_, i) => trade(dusty, "trade_sell", "0.001", (i + 1) * 60_000)),
    trade(unpriced, "trade_sell", null, 3 * HOUR),
    buy, { ...buy, kind: "trade_sell", event_slot: BALANCE_SLOT, coin_amount: "300", usd_value: null, venue: "other" },
    trade(away, "trade_buy", "6", 5 * HOUR), trade(away, "trade_buy", "999", HOUR, { venue: "cetus" }),
  ]);
  await f.swap(sold, 500, HOUR);
  assert.deepEqual(await f.lastOf(curve(sold)), ["sell", "9.13", 48], "not a tiny one, one past the read's checkpoint or clock, or a pool's");
  assert.equal(await f.lastOf(curve(dusty)), undefined, "a real one may stand behind the tiny ones");
  assert.deepEqual(await f.lastOf(curve(unpriced)), ["sell", null, 3]);
  assert.deepEqual(await f.lastOf(curve(routed)), ["buy", "4.00", 3], "what the route kept of the buy is no sale");
  assert.deepEqual(await f.lastOf(curve(away)), ["buy", "6.00", 5], "another venue's trade is not the curve's");
  assert.equal(await f.lastOf(curve(never)), undefined);
  assert.equal(await f.lastOf(curve(sold), { marketClockMs: undefined }), undefined);
});

test("a graduate's last trade is the newest swap in its own pools since its swaps are kept without a gap", async (t) => {
  const f = await fixture(t);
  const [own, quiet, before, tied] = ["b", "c", "d", "e"].map(coinType) as [string, string, string, string];
  // The tape alone never tells of a graduate: what it lacks may stand in a pool.
  await f.seed([trade(own, "trade_buy", "999", HOUR, { venue: "bluefin" }), trade(quiet, "trade_buy", "2", 130 * HOUR)]);
  await f.swap(own, 31.4, 30 * HOUR);
  await f.swap(own, 0.002, HOUR);
  await f.swap(own, 9, -HOUR);
  await f.swap(own, 700, HOUR, { poolId: UNRELATED });
  await f.swap(before, 7, 101 * HOUR);
  await f.swap(before, 6, 100 * HOUR);
  await f.swap(tied, 7, HOUR, { tx: 904 });
  await f.swap(tied, 3, HOUR, { tx: 903 });
  assert.deepEqual(await f.lastOf(pooled(own)), ["sell", "31.40", 30], "not a tiny one, one after the read's clock or another pool's");
  assert.equal(await f.lastOf(pooled(quiet)), undefined, "no swap to tell of");
  assert.equal(await f.lastOf(pooled(before)), undefined, "from before a gap, or of its last millisecond: a later one may be missing");
  assert.deepEqual(await f.lastOf(pooled(tied)), ["sell", "7.00", 1], "one millisecond: by the place on the chain");
  assert.equal(await f.lastOf({ ...pooled(own), pool_id: null }), undefined, "an unknown pool");
  assert.equal(await f.lastOf({ ...pooled(own), venue: "turbos" }), undefined, "a pool whose swaps nobody indexes");
  assert.equal(await f.lastOf(pooled(own), { dexClockMs: undefined }), undefined);
  await f.admin.query("UPDATE blast_infra_fixture.dex_swap_volume_coverage SET checkpoint = $1", [CHECKPOINT - 1]);
  assert.equal(await f.lastOf(pooled(own)), undefined, "the swaps are behind the read");
});

test("the parts of one trade are added up, and a transaction that can't be told as one trade has none", async (t) => {
  const f = await fixture(t);
  const [parts, gap, cut, both, bigger] = ["b", "c", "d", "e", "f"].map(coinType) as [string, string, string, string, string];
  const first = trade(parts, "trade_buy", "30", HOUR);
  const open = trade(gap, "trade_buy", "30", HOUR);
  const huge = trade(cut, "trade_buy", "1", HOUR);
  const turn = trade(both, "trade_buy", "7", HOUR);
  const large = trade(bigger, "trade_buy", "1", HOUR);
  await f.seed([
    first, { ...first, event_slot: 1, usd_value: "12" }, trade(parts, "trade_buy", "3", 2 * HOUR),
    open, { ...open, event_slot: 1, usd_value: null },
    ...Array.from({ length: LAST_TRADE_SCAN + 1 }, (_, event_slot) => ({ ...huge, event_slot })),
    turn, { ...turn, part: 1, kind: "trade_sell", usd_value: "8" },
    ...Array.from({ length: LAST_TRADE_SCAN - 1 }, (_, event_slot) => ({ ...large, event_slot })), trade(bigger, "trade_sell", "5", 2 * HOUR),
  ]);
  assert.deepEqual(await f.lastOf(curve(parts)), ["buy", "42.00", 1]);
  assert.deepEqual(await f.lastOf(curve(gap)), ["buy", null, 1]);
  assert.equal(await f.lastOf(curve(cut)), undefined, "more parts than one scan reads");
  assert.deepEqual(await f.lastOf(curve(bigger)), ["buy", "49.00", 1], "all of them read");
  assert.equal(await f.lastOf(curve(both)), undefined, "it traded both ways");
  const [split, dust, kept] = ["2", "3", "4"].map(coinType) as [string, string, string];
  const cent = trade(split, "trade_buy", "1", HOUR);
  const specks = trade(dust, "trade_buy", "0.006", HOUR);
  const speck = trade(kept, "trade_buy", "1", HOUR);
  await f.seed([
    cent, { ...cent, event_slot: 1, usd_value: "0.009" },
    specks, { ...specks, event_slot: 1 }, trade(dust, "trade_sell", "8", 2 * HOUR),
    speck, { ...speck, event_slot: 1, kind: "trade_sell", usd_value: "0.009" },
  ]);
  assert.deepEqual(await f.lastOf(curve(split)), ["buy", "1.01", 1], "a part under a cent is part of it");
  assert.deepEqual(await f.lastOf(curve(dust)), ["buy", "0.01", 1], "two such parts are a trade");
  assert.equal(await f.lastOf(curve(kept)), undefined, "however small, it traded both ways");
  const swapped = coinType("9");
  for (const [event, usd] of [[1, 10], [2, 5.5]] as const) await f.swap(swapped, usd, HOUR, { tx: 990, event });
  assert.deepEqual(await f.lastOf(pooled(swapped)), ["sell", "15.50", 1]);
  await f.swap(swapped, 4, HOUR, { tx: 990, event: 3, side: "buy" });
  assert.equal(await f.lastOf(pooled(swapped)), undefined);
  const lapsed = AbortSignal.abort();
  assert.equal((await f.lastRead([curve(split)], lapsed)).size, 1);
  await assert.rejects(f.lastRead([pooled(swapped)], lapsed), "nobody waits for it, so no second query");
  const unsided = await fixture(t, { sided: false });
  await unsided.swap(parts, 9, HOUR);
  for (const event of [1, 2]) await unsided.swap(gap, 9, HOUR, { tx: 991, event });
  assert.deepEqual(await unsided.lastOf(pooled(parts)), [null, "9.00", 1]);
  assert.equal(await unsided.lastOf(pooled(gap)), undefined, "two swaps that may be a buy and a sale");
});
