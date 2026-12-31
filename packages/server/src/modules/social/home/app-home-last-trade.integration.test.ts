import assert from "node:assert/strict";
import test from "node:test";

import { createPool } from "@blast/core/modules/database/pool.ts";
import { autocommitReader } from "@blast/core/modules/database/transaction.ts";
import { readAppHomeDetails } from "@blast/server/modules/social/home/app-home.ts";
import type { SwapBounds } from "@blast/server/modules/social/home/dex-volume.ts";
import { APP_HOME_LAST_TRADE_SCAN, type LastTradeFacts } from "@blast/server/modules/social/home/last-trade.ts";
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
const curve = (coin_type: string): LastTradeFacts & { presale_id: null } => ({
  coin_type, launch_id: pool(9), presale_id: null, curve_lifecycle: "live", venue: "blast_curve", pool_id: pool(9), graduated_ms: null, tracked_pool_only: false,
});
/** A graduate trading in `OWN`; its swaps are kept from before it graduated, unless `graduatedAgo` says otherwise. */
const pooled = (coin_type: string, graduatedAgo = 90 * HOUR) => ({
  ...curve(coin_type), curve_lifecycle: "migrated", venue: "cetus", pool_id: OWN, graduated_ms: String(AT - graduatedAgo),
});
const BOTH = ["trade_buy", "trade_sell"];

async function fixture(t: test.TestContext, { sided = true, coveredTo = CHECKPOINT } = {}) {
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
  await admin.query("INSERT INTO blast_infra_fixture.dex_swap_volume_coverage VALUES ($1, $2)", [coveredTo, AT - 100 * HOUR]);
  const db = autocommitReader(replica, "social");
  const bounds: SwapBounds = { marketCheckpoint: CHECKPOINT, dexClockMs: AT, hasDexTradeSides: sided };
  return {
    seed: (activity: ChainActivityRow[]) => seedChainRead(admin, { activity }),
    swap: (coin: string, usd: number | null, ago: number, { side = "sell", poolId = OWN, tx = slot += 1, event = 0, checkpoint = 8_000 } = {}) => admin.query(
      `INSERT INTO blast_infra_fixture.dex_swap_volume (checkpoint, tx_slot, event_slot, timestamp_ms, venue, pool_id, coin_type, quote_type, quote_amount, usd_value${sided ? ", trade_side" : ""})
       VALUES ($1, $2, $3, $4, 'cetus', $5, $6, $7, 1, $8${sided ? ", $9" : ""})`, [checkpoint, tx, event, AT - ago, poolId, coin, SUI, usd, ...sided ? [side] : []]),
    details: (coin: LastTradeFacts & { presale_id: null }, { kinds = BOTH, reader = db, over = {} as Partial<SwapBounds> } = {}) =>
      readAppHomeDetails({ replica: reader, primary: db }, [coin], { kinds, bounds: { ...bounds, ...over } }).then((details) => details.get(coin.coin_type)),
    db,
  };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;
const lastOf = async ({ details }: Fixture, ...args: Parameters<Fixture["details"]>) => {
  const last = (await details(...args))?.lastTrade;
  return last && [last.side, last.usd, (AT - last.at_ms) / HOUR];
};

test("a curve's last trade: its side, dollars and time, never a tiny one, a route's leftover or one past the read", async (t) => {
  const f = await fixture(t);
  const [sold, dusty, unpriced, routed, never] = ["b", "c", "d", "e", "f"].map(coinType) as [string, string, string, string, string];
  const buy = trade(routed, "trade_buy", "4", 3 * HOUR, { quote_amount: "4", coin_amount: "100000" });
  await f.seed([
    trade(sold, "trade_buy", "12.5", 50 * HOUR), trade(sold, "trade_sell", "9.129", 48 * HOUR), trade(sold, "trade_buy", "0.004", 2 * HOUR),
    trade(sold, "trade_buy", "77", HOUR, { checkpoint: CHECKPOINT + 1 }),
    trade(dusty, "trade_buy", "5", 90 * HOUR), ...Array.from({ length: APP_HOME_LAST_TRADE_SCAN }, (_, i) => trade(dusty, "trade_sell", "0.001", (i + 1) * 60_000)),
    trade(unpriced, "trade_sell", null, 3 * HOUR),
    buy, { ...buy, kind: "trade_sell", event_slot: BALANCE_SLOT, coin_amount: "300", usd_value: null, venue: "other" },
  ]);
  assert.deepEqual(await lastOf(f, curve(sold)), ["sell", "9.13", 48]);
  assert.deepEqual(await lastOf(f, curve(sold), { kinds: ["trade_buy"] }), ["buy", "12.50", 50]);
  assert.equal(await lastOf(f, curve(sold), { kinds: [] }), undefined);
  assert.equal(await lastOf(f, curve(dusty)), undefined, "a real one may stand behind the tiny ones");
  assert.deepEqual(await lastOf(f, curve(unpriced)), ["sell", null, 3]);
  assert.deepEqual(await lastOf(f, curve(routed)), ["buy", "4.00", 3], "what the route kept of the buy is no sale");
  assert.equal(await lastOf(f, curve(never)), undefined);
  await f.swap(sold, 500, HOUR);
  assert.deepEqual(await lastOf(f, curve(sold)), ["sell", "9.13", 48], "a coin on its curve has no pool of its own");
  assert.deepEqual(Object.keys((await f.details(curve(sold)))!.lastTrade!).toSorted(), ["at_ms", "side", "usd"]);
});

test("a trade filled in parts is one trade: its dollars are their sum, and unknown when a part is", async (t) => {
  const f = await fixture(t);
  const [parts, gap, cut, both] = ["b", "c", "d", "e"].map(coinType) as [string, string, string, string];
  const first = trade(parts, "trade_buy", "30", HOUR);
  const open = trade(gap, "trade_buy", "30", HOUR);
  const huge = trade(cut, "trade_buy", "1", HOUR);
  const turn = trade(both, "trade_buy", "7", HOUR);
  await f.seed([
    first, { ...first, event_slot: 1, usd_value: "12" }, trade(parts, "trade_buy", "3", 2 * HOUR),
    open, { ...open, event_slot: 1, usd_value: null },
    ...Array.from({ length: APP_HOME_LAST_TRADE_SCAN + 1 }, (_, event_slot) => ({ ...huge, event_slot })),
    turn, { ...turn, part: 1, kind: "trade_sell", usd_value: "8" },
  ]);
  assert.deepEqual(await lastOf(f, curve(parts)), ["buy", "42.00", 1]);
  assert.deepEqual(await lastOf(f, curve(gap)), ["buy", null, 1]);
  assert.deepEqual(await lastOf(f, curve(cut)), ["buy", null, 1], "more parts than one scan reads");
  assert.deepEqual(await lastOf(f, curve(both)), ["sell", "8.00", 1], "the later side, by the last coordinate too");
  const pooledParts = coinType("9");
  for (const [event, usd] of [[1, 10], [2, 5.5]] as const) await f.swap(pooledParts, usd, HOUR, { tx: 990, event });
  assert.deepEqual(await lastOf(f, pooled(pooledParts)), ["sell", "15.50", 1]);
});

test("a graduate's last trade is the later of the tape's and its own pool's, each swap once", async (t) => {
  const f = await fixture(t);
  const [own, other, same, tied, quiet] = ["b", "c", "d", "e", "f"].map(coinType) as [string, string, string, string, string];
  const seen = trade(same, "trade_buy", "30", HOUR, { venue: "cetus" });
  await f.seed([trade(own, "trade_buy", "400", 95 * HOUR), trade(other, "trade_buy", "400", 95 * HOUR), seen, trade(tied, "trade_buy", "3", HOUR, { tx_slot: 903 }), trade(quiet, "trade_buy", "2", 130 * HOUR)]);
  await f.swap(own, 31.4, 30 * HOUR);
  await f.swap(own, 0.002, HOUR);
  await f.swap(own, 9, -HOUR);
  await f.swap(other, 60, 20 * HOUR);
  await f.swap(other, 999, HOUR, { poolId: UNRELATED });
  await f.swap(same, 30, HOUR, { tx: seen.tx_slot });
  await f.swap(tied, 7, HOUR, { tx: 904 });
  assert.deepEqual(await lastOf(f, pooled(own)), ["sell", "31.40", 30], "not the tiny one, nor one after the read's clock");
  assert.deepEqual(await lastOf(f, pooled(other)), ["sell", "60.00", 20], "another pool's swap is not the coin's");
  assert.deepEqual(await lastOf(f, pooled(same)), ["buy", "30.00", 1], "the tape's row of a swap stands for it");
  assert.deepEqual(await lastOf(f, pooled(tied)), ["sell", "7.00", 1], "one millisecond: by the place on the chain");
  assert.deepEqual(await lastOf(f, pooled(quiet)), ["buy", "2.00", 130], "no swap since it graduated");
  assert.equal(await lastOf(f, pooled(quiet, 120 * HOUR)), undefined, "it graduated before its swaps were kept, so one may be missing");
  assert.equal(await lastOf(f, pooled(own), { kinds: ["trade_buy"] }), undefined, "one side alone never brings a swap");
  assert.equal(await lastOf(f, pooled(own), { over: { dexClockMs: undefined } }), undefined);
});

test("where the swaps can't tell the last trade there is none, and the board still loads", async (t) => {
  const f = await fixture(t);
  const [churned, revived] = ["b", "c"].map(coinType) as [string, string];
  const old = (coin: string) => trade(coin, "trade_buy", "60", 80 * HOUR);
  await f.seed([old(churned), trade(revived, "trade_buy", "5", 1_000)]);
  for (let n = 1; n <= APP_HOME_LAST_TRADE_SCAN; n++) for (const coin of [churned, revived]) await f.swap(coin, 0.001, n * 60_000);
  assert.equal(await lastOf(f, pooled(churned)), undefined, "a real swap may stand behind the tiny ones");
  assert.deepEqual((await f.details(pooled(revived)))?.lastTrade, { side: "buy", usd: "5.00", at_ms: AT - 1_000 }, "newer than all of them");
  const failing = { ...f.db, read: ((sql: string, values: never) => sql.includes("dex_swap_volume_coverage") ? Promise.reject(new Error("no swaps")) : f.db.read(sql, values)) as typeof f.db.read };
  const without = await f.details(pooled(churned), { reader: failing });
  assert.deepEqual([without?.lastTrade, without?.lastTradeMs], [undefined, AT - 80 * HOUR]);
  const late = await fixture(t, { coveredTo: CHECKPOINT - 1 });
  await late.seed([old(churned)]);
  await late.swap(churned, 9, 70 * HOUR);
  assert.equal(await lastOf(late, pooled(churned)), undefined, "the swaps are behind the tape");
  const unsided = await fixture(t, { sided: false });
  await unsided.swap(churned, 9, 70 * HOUR);
  assert.deepEqual(await lastOf(unsided, pooled(churned)), [null, "9.00", 70]);
});
