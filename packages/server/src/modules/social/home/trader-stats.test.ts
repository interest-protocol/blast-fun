import assert from "node:assert/strict";
import test from "node:test";

import { createHolderHealthHold, HOLDER_HEALTH_FRESH_MS, HOLDER_HEALTH_HOLD_MS, holderHealthWithin, knownTraderStatsOf, readHolderHealth, sidesNetUsd, traderStatsOf, type HolderHealthRow } from "./trader-stats.ts";

const side = (kind: string, usd: string | null, unpriced = "0") => ({ kind, usd, unpriced });

test("a filling curve's net is its priced buys less its sells, and unknown with an unpriced trade", () => {
  assert.equal(sidesNetUsd([side("trade_buy", "120.50"), side("trade_sell", "20.25"), side("presale_commit", "999.00")]), "100.25", "only trades count");
  assert.equal(sidesNetUsd([side("trade_buy", "1.004"), side("trade_sell", "1.00")]), "0.00", "never -0.00");
  assert.equal(sidesNetUsd([side("trade_buy", "5.00"), side("trade_sell", "1.00", "1")]), null);
  assert.equal(sidesNetUsd([]), "0.00", "no trades is a known zero");
});

test("trader stats: shares of the live supply; no launcher is no dev; no holder row is untracked", () => {
  const row = (over: Partial<HolderHealthRow>): HolderHealthRow => ({ coin_type: "0x1::c::C", top10: "400", launcher: "0xdev", dev_balance: "25", dev_sold: false, ...over });
  assert.deepEqual(traderStatsOf(row({}), "1000", "3.00", 7), { top10_bps: 4_000, dev: { bps: 250, sold: false }, net_usd: "3.00", net_as_of_ms: 7 });
  assert.deepEqual(traderStatsOf(row({ dev_balance: null, dev_sold: true }), "1000", null, 7).dev, { bps: 0, sold: true }, "a dev who sold everything holds none");
  assert.equal(traderStatsOf(row({ launcher: null }), "1000", null, 7).dev, null);
  assert.equal(traderStatsOf(row({ top10: null }), "1000", null, 7).top10_bps, null);
  assert.equal(traderStatsOf(undefined, "1000", null, 7).top10_bps, null);
  assert.deepEqual(traderStatsOf(row({}), null, null, 7), { top10_bps: null, dev: { bps: null, sold: false }, net_usd: null, net_as_of_ms: null }, "no supply, no shares; no net, no time");
});

const coin = (coin_type: string) => ({ coin_type, presale_id: null, pool_id: null, launch_id: null });
const health = (coin_type: string, top10: string | null, launcher: string | null = null): HolderHealthRow => ({ coin_type, top10, launcher, dev_balance: launcher ? "5" : null, dev_sold: false });
const rowsOf = (...rows: HolderHealthRow[]) => new Map(rows.map((row) => [row.coin_type, row]));
const answer = (...rows: HolderHealthRow[]) => async () => rowsOf(...rows);
/** A read the test lands by hand, after the page's budget has lapsed. */
function lateRead() {
  let land!: (rows: ReadonlyMap<string, HolderHealthRow>) => void;
  const rows = new Promise<ReadonlyMap<string, HolderHealthRow>>((resolve) => { land = resolve; });
  let reads = 0;
  return { read: () => { reads += 1; return rows; }, land, reads: () => reads };
}
const tick = () => new Promise<void>((resolve) => { setImmediate(resolve); });

test("holder health past its budget: held coins keep their last good rows, the late read refills them, a cold coin goes without", async () => {
  let now = 1_800_000_000_000;
  const hold = createHolderHealthHold({ now: () => now });
  assert.deepEqual([...(await hold.read([coin("A"), coin("B")], answer(health("A", "1"), health("B", "2")), 50, 1))!.keys()], ["A", "B"]);

  now += HOLDER_HEALTH_FRESH_MS;
  const late = lateRead();
  const coins = [coin("C"), coin("B"), coin("A")];
  const [missed, joined] = await Promise.all([hold.read(coins, late.read, 0, 1), hold.read(coins, late.read, 0, 1)]);
  assert.equal(late.reads(), 1, "one read per coin set while it runs");
  assert.deepEqual(missed, rowsOf(health("A", "1"), health("B", "2")), "the held rows; C was never read, so it has none");
  assert.deepEqual(joined, missed);

  late.land(rowsOf(health("A", "10"), health("B", "20"), health("C", "30")));
  await tick();
  const next = await hold.read(coins, answer(), 50, 1);
  assert.deepEqual([...next!.values()].map((row) => row.top10), ["10", "20", "30"], "the late read filled the hold; all fresh, so no read");
});

test("holder health past its budget with nothing held: the page goes without, as before", async () => {
  const never = () => new Promise<ReadonlyMap<string, HolderHealthRow>>(() => {});
  assert.equal(await createHolderHealthHold().read([coin("A")], never, 0, 1), null);
  assert.equal(await holderHealthWithin(undefined, [coin("A")], never, 0, 1), null, "without a hold too");
  let now = 1_800_000_000_000;
  const hold = createHolderHealthHold({ now: () => now });
  await hold.read([coin("A")], answer(health("A", "1")), 50, 1);
  now += HOLDER_HEALTH_HOLD_MS + 1;
  assert.equal(await hold.read([coin("A")], never, 0, 1), null, "a row past the hold is gone");
});

test("holder health reads: a fresh page reads nothing, and past the process cap a page serves what is held", async () => {
  let now = 1_800_000_000_000;
  const hold = createHolderHealthHold({ maxReads: 1, now: () => now });
  await hold.read([coin("A")], answer(health("A", "1")), 50, 1);
  let reads = 0;
  const counted = async () => { reads += 1; return rowsOf(health("A", "2")); };
  now += HOLDER_HEALTH_FRESH_MS - 1;
  assert.equal((await hold.read([coin("A")], counted, 50, 1))?.get("A")?.top10, "1", "every coin held and young: no read");
  assert.equal(reads, 0);

  const late = lateRead();
  await hold.read([coin("B")], late.read, 0, 1);
  now += 2;
  assert.equal((await hold.read([coin("A")], counted, 0, 1))?.get("A")?.top10, "1", "the one read slot is taken: the held row, no read");
  assert.equal(reads, 0);
  late.land(rowsOf(health("B", "9")));
  await tick();
  assert.equal((await hold.read([coin("A")], counted, 50, 1))?.get("A")?.top10, "2", "the slot is free again: a stale row is read");
  assert.equal(reads, 1);
});

test("trader stats supply: untracked stands without one, a known share takes the last good supply, else the coin goes without", () => {
  const hold = createHolderHealthHold();
  const untracked = health("U", null);
  assert.deepEqual(knownTraderStatsOf(untracked, hold.supply("U", null), null, 1), { top10_bps: null, dev: null, net_usd: null, net_as_of_ms: null }, "untracked Top 10, no dev: as before");

  assert.equal(hold.supply("A", "1000"), "1000", "a page that knows the supply holds it");
  assert.deepEqual(knownTraderStatsOf(health("A", "100", "0xdev"), hold.supply("A", null), null, 1)?.top10_bps, 1_000, "a failed supply read takes the held one");
  assert.deepEqual(knownTraderStatsOf(health("A", "100", "0xdev"), hold.supply("A", null), null, 1)?.dev, { bps: 50, sold: false });

  assert.equal(knownTraderStatsOf(health("B", "100"), hold.supply("B", null), null, 1), undefined, "a Top 10 with no supply ever seen: no trader_stats, never a null share");
  assert.equal(knownTraderStatsOf(health("D", null, "0xdev"), hold.supply("D", null), null, 1), undefined, "a dev with no supply: the same");
  assert.equal(knownTraderStatsOf(undefined, "1000", null, 1), undefined, "no holder row: no trader_stats");
});

test("holder health reads: a busy page waits within its budget for the running read, then serves what it held", async () => {
  const hold = createHolderHealthHold({ maxReads: 1 });
  const late = lateRead();
  await hold.read([coin("A"), coin("B")], late.read, 0, 1);
  let reads = 0;
  const waiting = hold.read([coin("B")], async () => { reads += 1; return rowsOf(); }, 60_000, 1);
  late.land(rowsOf(health("A", "1"), health("B", "2")));
  assert.deepEqual(await waiting, rowsOf(health("B", "2")), "a cold page at the cap gets the running read's rows");
  assert.equal(reads, 0, "and starts none of its own");
});

test("holder health reads: a read that never settles frees its slot after slotMs", async () => {
  const hold = createHolderHealthHold({ maxReads: 1, slotMs: 5 });
  await hold.read([coin("A")], () => new Promise<ReadonlyMap<string, HolderHealthRow>>(() => {}), 0, 1);
  let reads = 0;
  const counted = async () => { reads += 1; return rowsOf(health("B", "2")); };
  assert.equal(await hold.read([coin("B")], counted, 0, 1), null, "the hung read holds the only slot");
  assert.equal(reads, 0);
  await new Promise<void>((resolve) => { setTimeout(resolve, 20); });
  assert.equal((await hold.read([coin("B")], counted, 50, 1))?.get("B")?.top10, "2", "past slotMs the slot is free");
  assert.equal(reads, 1);
});

test("trader stats: a share that cannot be placed leaves the coin without trader_stats", () => {
  assert.equal(knownTraderStatsOf(health("A", "2000"), "1000", null, 1), undefined, "Top 10 above the supply");
  assert.equal(knownTraderStatsOf(health("A", "100"), "0", null, 1), undefined, "a supply of 0");
  assert.equal(knownTraderStatsOf({ ...health("A", "100", "0xdev"), dev_balance: "5000" }, "1000", null, 1), undefined, "the dev above the supply");
  assert.equal(knownTraderStatsOf(health("A", "100", "0xdev"), "1000", null, 1)?.top10_bps, 1_000, "both placeable: sent");
});

test("holder health hold: a read as of an older checkpoint never replaces a newer row; with nothing newer it fills", async () => {
  let now = 1_800_000_000_000;
  const hold = createHolderHealthHold({ now: () => now });
  const older = lateRead();
  await hold.read([coin("A"), coin("B")], older.read, 0, 10);
  await hold.read([coin("A")], answer({ ...health("A", "1", "0xdev"), dev_sold: true }), 50, 20);
  older.land(rowsOf({ ...health("A", "1", "0xdev"), dev_sold: false }, health("B", "2")));
  await tick();
  now += HOLDER_HEALTH_FRESH_MS;
  const held = await hold.read([coin("A"), coin("B")], () => new Promise<ReadonlyMap<string, HolderHealthRow>>(() => {}), 0, 30);
  assert.equal(held?.get("A")?.dev_sold, true, "the newer read's sold dev stands");
  assert.equal(held?.get("B")?.top10, "2", "the late read still fills a coin nothing newer holds");
});

test("holder health hold: a page past its budget serves the hold as it is then, not as it was when it started", async () => {
  const hold = createHolderHealthHold();
  const slow = lateRead();
  const other = lateRead();
  await hold.read([coin("A"), coin("B")], slow.read, 0, 1);
  const page = hold.read([coin("A")], other.read, 30, 1);
  slow.land(rowsOf(health("A", "1"), health("B", "2")));
  assert.equal((await page)?.get("A")?.top10, "1", "A landed while this page waited on its own read");
});

test("Top 10 leaves out blast-infra's listed service wallets only once the reader may read them", async () => {
  const reads: [string, readonly unknown[]][] = [];
  const db = {
    read: async <T extends object>(sql: string, params: readonly unknown[] = []) => {
      reads.push([sql, params]);
      return { rows: [] as T[], command: "SELECT", rowCount: 0, oid: 0, fields: [] };
    },
  };
  const coins = [{ coin_type: "0x1::c::C", presale_id: "0xsale", pool_id: "0xpool", launch_id: null }];
  await readHolderHealth(db, coins, { marketCheckpoint: 9 });
  await readHolderHealth(db, coins, { marketCheckpoint: 9, hasWalletServices: true });
  const services = "NOT EXISTS (SELECT 1 FROM chain_read_v1.wallet_services ws WHERE ws.owner = cb.owner)";
  assert.equal(reads[0]?.[0].includes(services), false, "without the view the read names it nowhere");
  assert.equal(reads[1]?.[0].includes(services), true);
  // The same parameters either way: the sale's and pool's own addresses, and the market checkpoint.
  assert.deepEqual(reads.map(([, params]) => params), [[["0x1::c::C"], ["0xsale", "0xpool"], 9], [["0x1::c::C"], ["0xsale", "0xpool"], 9]]);
});

test("Top 10 says it leaves out listed service wallets only when it was read without them", () => {
  const row: HolderHealthRow = { coin_type: "0x1::c::C", top10: "100", launcher: null, dev_balance: null, dev_sold: false };
  assert.equal("top10_excludes_services" in traderStatsOf(row, "1000", null, 1), false);
  assert.equal(traderStatsOf({ ...row, services_excluded: true }, "1000", null, 1).top10_excludes_services, true);
  // No figure, no claim about one.
  assert.equal("top10_excludes_services" in traderStatsOf({ ...row, top10: null, services_excluded: true }, "1000", null, 1), false);
});
