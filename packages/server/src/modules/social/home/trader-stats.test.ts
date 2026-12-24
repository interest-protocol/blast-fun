import assert from "node:assert/strict";
import test from "node:test";

import { createHolderHealthHold, HOLDER_HEALTH_FRESH_MS, HOLDER_HEALTH_HOLD_MS, HOLDER_HEALTH_TOP, holderHealthOf, holderHealthWithin, knownTraderStatsOf, parseOptIn, readHolderHealth, sidesNetUsd, traderStatsOf, type HolderHealthRow } from "./trader-stats.ts";
import { BudgetLapsed } from "@blast/server/modules/social/optional-source.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";

const side = (kind: string, usd: string | null, unpriced = "0") => ({ kind, usd, unpriced });

test("a filling curve's net is its priced buys less its sells, and unknown with an unpriced trade", () => {
  assert.equal(sidesNetUsd([side("trade_buy", "120.50"), side("trade_sell", "20.25"), side("presale_commit", "999.00")]), "100.25", "only trades count");
  assert.equal(sidesNetUsd([side("trade_buy", "1.004"), side("trade_sell", "1.00")]), "0.00", "never -0.00");
  assert.equal(sidesNetUsd([side("trade_buy", "5.00"), side("trade_sell", "1.00", "1")]), null);
  assert.equal(sidesNetUsd([]), "0.00", "no trades is a known zero");
});

test("trader stats: shares of the live supply; no dev wallet is no dev; no holder row is untracked", () => {
  const row = (over: Partial<HolderHealthRow>): HolderHealthRow => ({ coin_type: "0x1::c::C", top10: "400", top25: "550", dev: "0xdev", dev_balance: "25", dev_sold: false, ...over });
  assert.deepEqual(traderStatsOf(row({}), "1000", "3.00", 7), { top10_bps: 4_000, dev: { bps: 250, sold: false }, net_usd: "3.00", net_as_of_ms: 7 });
  assert.deepEqual(traderStatsOf(row({ dev_balance: null, dev_sold: true }), "1000", null, 7).dev, { bps: 0, sold: true }, "a dev who sold everything holds none");
  assert.equal(traderStatsOf(row({ dev: null }), "1000", null, 7).dev, null);
  assert.equal(traderStatsOf(row({ top10: null }), "1000", null, 7).top10_bps, null);
  assert.equal(traderStatsOf(undefined, "1000", null, 7).top10_bps, null);
  assert.deepEqual(traderStatsOf(row({}), null, null, 7), { top10_bps: null, dev: { bps: null, sold: false }, net_usd: null, net_as_of_ms: null }, "no supply, no shares; no net, no time");
});

test("holder health: Top 10 sums the first ten of the 25 largest balances, Top 25 all of them", () => {
  assert.equal(HOLDER_HEALTH_TOP, 25);
  const base = { coin_type: "0x1::c::C", dev: null, dev_balance: null, dev_sold: false };
  // 30 holders, largest first: 30, 29, ..., 1 (the statement sends at most 25; more never count).
  const top = Array.from({ length: 30 }, (_, i) => String(30 - i));
  const of = (balances: readonly string[] | null, tracked = true) => holderHealthOf({ ...base, tracked, top: balances });
  assert.deepEqual(of(top.slice(0, 25)), { ...base, top10: "255", top25: "450" }, "30..21 and 30..6");
  assert.deepEqual(of(top), { ...base, top10: "255", top25: "450" }, "a 26th balance never counts");
  assert.deepEqual(of(top.slice(0, 12)), { ...base, top10: "255", top25: "294" }, "past ten holders Top 10 stays the first ten");
  assert.deepEqual(of(["7", "3"]), { ...base, top10: "10", top25: "10" }, "fewer than ten: both are every holder");
  assert.deepEqual(of(["123456789012345678901234567890", "1"]), { ...base, top10: "123456789012345678901234567891", top25: "123456789012345678901234567891" }, "exact past 2^53");
  assert.deepEqual(of(null), { ...base, top10: "0", top25: "0" }, "a Blast coin no wallet holds");
  assert.deepEqual(of(null, false), { ...base, top10: null, top25: null }, "another coin with no holder row is untracked");
  assert.deepEqual(of(["5"], false), { ...base, top10: "5", top25: "5" }, "an untracked coin with holder rows still sums them");
});

test("trader stats: top25_bps only when asked for, as a floored share of the live supply", () => {
  const row = health("0x1::c::C", "400", "0xdev");
  const withTop = { ...row, top25: "555" };
  assert.equal("top25_bps" in traderStatsOf(withTop, "1000", null, 7), false, "not asked: no field, so an older tab's strict parse holds");
  assert.equal("top25_bps" in traderStatsOf(withTop, "1000", null, 7, { top25: false }), false);
  assert.equal("top25_bps" in knownTraderStatsOf(withTop, "1000", null, 7)!, false);
  assert.deepEqual(traderStatsOf(withTop, "1000", "1.00", 7, { top25: true }), { top10_bps: 4_000, top25_bps: 5_550, dev: { bps: 50, sold: false }, net_usd: "1.00", net_as_of_ms: 7 });
  assert.equal(traderStatsOf(withTop, "3000", null, 7, { top25: true }).top25_bps, 1_850, "floored: 555/3000 is 1850 bps");
  assert.equal(traderStatsOf({ ...withTop, top10: null, top25: null }, "1000", null, 7, { top25: true }).top25_bps, null, "untracked");
  assert.equal(traderStatsOf(undefined, "1000", null, 7, { top25: true }).top25_bps, null);
  assert.equal(knownTraderStatsOf(withTop, "1000", null, 7, { top25: true })?.top25_bps, 5_550);
  // A Top 25 that cannot be placed leaves out only top25_bps: asking for more never returns less.
  const over = { ...row, top10: "400", top25: "1500" };
  const plain = knownTraderStatsOf(over, "1000", "2.00", 7);
  assert.deepEqual(plain, { top10_bps: 4_000, dev: { bps: 50, sold: false }, net_usd: "2.00", net_as_of_ms: 7 });
  assert.deepEqual(knownTraderStatsOf(over, "1000", "2.00", 7, { top25: true }), plain, "Top 25 above the supply: Top 10 and the dev stand");
  assert.deepEqual(knownTraderStatsOf({ ...over, top10: null, dev: null }, "0", null, 7, { top25: true }), { top10_bps: null, dev: null, net_usd: null, net_as_of_ms: null }, "a supply of 0: the untracked stats stand");
  assert.deepEqual(knownTraderStatsOf({ ...over, top10: null, top25: null, dev: null }, null, null, 7, { top25: true }), { top10_bps: null, top25_bps: null, dev: null, net_usd: null, net_as_of_ms: null }, "untracked: a known null");
  assert.deepEqual(Object.keys(knownTraderStatsOf(withTop, "1000", null, 7, { top25: true })!), ["top10_bps", "top25_bps", "dev", "net_usd", "net_as_of_ms"]);
});

test("top25=1 opts in; any other value is refused", () => {
  assert.equal(parseOptIn(new URLSearchParams(""), "top25"), false);
  assert.equal(parseOptIn(new URLSearchParams("trader_stats=1"), "top25"), false);
  assert.equal(parseOptIn(new URLSearchParams("top25=1"), "top25"), true);
  for (const query of ["top25=0", "top25=true", "top25=", "top25=1&top25=1"]) {
    assert.throws(() => parseOptIn(new URLSearchParams(query), "top25"), (error: unknown) => error instanceof SocialRouteError && error.code === "invalid_parameter" && error.extra.parameter === "top25", query);
  }
});

const coin = (coin_type: string) => ({ coin_type, presale_id: null, pool_id: null, launch_id: null });
const health = (coin_type: string, top10: string | null, dev: string | null = null): HolderHealthRow => ({ coin_type, top10, top25: top10, dev, dev_balance: dev ? "5" : null, dev_sold: false });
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

test("holder health hold: a held row still serves top25_bps after a budget miss", async () => {
  let now = 1_800_000_000_000;
  const hold = createHolderHealthHold({ now: () => now });
  const landed = { ...health("A", "400", "0xdev"), top25: "555" };
  await hold.read([coin("A")], async () => rowsOf(landed), 50, 1);
  assert.equal(hold.supply("A", "1000"), "1000");
  // Past the fresh window the page reads again, and that read misses its budget: the page serves the held row.
  now += HOLDER_HEALTH_FRESH_MS;
  let reads = 0;
  const held = await hold.read([coin("A")], () => { reads += 1; return new Promise<ReadonlyMap<string, HolderHealthRow>>(() => {}); }, 0, 2);
  assert.equal(reads, 1, "the stale row was read again");
  assert.deepEqual(held?.get("A"), landed, "the held row keeps its Top 25");
  const stats = knownTraderStatsOf(held?.get("A"), hold.supply("A", null), null, 1, { top25: true });
  assert.deepEqual([stats?.top10_bps, stats?.top25_bps, stats?.dev], [4_000, 5_550, { bps: 50, sold: false }]);
  assert.equal("top25_bps" in knownTraderStatsOf(held?.get("A"), hold.supply("A", null), null, 1)!, false, "a page that did not ask: no field");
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

test("holder health reads: one still waiting for a connection when its page gives up fills the hold, and is dropped past startMs", async () => {
  /** A read that waits for a connection until `connect`, or until its start deadline. */
  const queued = () => {
    let connect = () => {};
    const read = (startBy: AbortSignal) => new Promise<ReadonlyMap<string, HolderHealthRow>>((resolve, reject) => {
      connect = () => { resolve(rowsOf(health("A", "1"))); };
      startBy.addEventListener("abort", () => { reject(new BudgetLapsed("never started", { cause: startBy.reason })); }, { once: true });
    });
    return { read, connect: () => { connect(); } };
  };
  const hold = createHolderHealthHold();
  const late = queued();
  assert.equal(await hold.read([coin("A")], late.read, 0, 1), null, "nothing held yet: this page goes without");
  late.connect();
  await tick();
  assert.equal((await hold.read([coin("A")], answer(), 0, 1))?.get("A")?.top10, "1", "the next page has it");

  const strict = createHolderHealthHold({ maxReads: 1, startMs: 5 });
  await strict.read([coin("A")], queued().read, 0, 1);
  await new Promise<void>((resolve) => { setTimeout(resolve, 20); });
  assert.equal((await strict.read([coin("B")], answer(health("B", "2")), 50, 1))?.get("B")?.top10, "2", "a dropped read frees its slot");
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

test("holder health reads: a page whose read lands behind a newer one gets the newer row", async () => {
  const hold = createHolderHealthHold();
  const slow = lateRead();
  const page = hold.read([coin("A"), coin("B")], slow.read, 1_000, 10);
  await hold.read([coin("A")], answer({ ...health("A", "1", "0xdev"), dev_sold: true }), 50, 20);
  slow.land(rowsOf({ ...health("A", "1", "0xdev"), dev_sold: false }, health("B", "2")));
  assert.deepEqual([(await page)?.get("A")?.dev_sold, (await page)?.get("B")?.top10], [true, "2"]);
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
  const row: HolderHealthRow = { coin_type: "0x1::c::C", top10: "100", top25: "100", dev: null, dev_balance: null, dev_sold: false };
  assert.equal("top10_excludes_services" in traderStatsOf(row, "1000", null, 1), false);
  assert.equal(traderStatsOf({ ...row, services_excluded: true }, "1000", null, 1).top10_excludes_services, true);
  // No figure, no claim about one.
  assert.equal("top10_excludes_services" in traderStatsOf({ ...row, top10: null, services_excluded: true }, "1000", null, 1), false);
});

test("the launcher has its own figures only when asked for, against the live supply", () => {
  const row: HolderHealthRow = { coin_type: "0x1::c::C", top10: "100", top25: "100", dev: "0xnew", dev_balance: "10", dev_sold: false, launcher: { balance: "300", bought: "1500", sold: "1200" } };
  assert.equal("launcher" in traderStatsOf(row, "1000", null, 1), false, "a tab from before the field refuses it");
  // It sold, bought again and sold again: past the whole supply, which is still a figure.
  assert.deepEqual(traderStatsOf(row, "1000", null, 1, { launcher: true }).launcher, { bps: 3_000, sold: true, bought_bps: 15_000, sold_bps: 12_000 });
  assert.deepEqual(traderStatsOf(row, null, null, 1, { launcher: true }).launcher, { bps: null, sold: true, bought_bps: null, sold_bps: null }, "the sale stands without a supply");
  assert.equal("launcher" in traderStatsOf({ ...row, launcher: null }, "1000", null, 1, { launcher: true }), false, "one wallet, one figure");
});

test("holder health: a page with a coin nothing is held for waits longer for it; one with every coin held does not", async () => {
  let now = 1_800_000_000_000;
  const hold = createHolderHealthHold({ now: () => now });
  const slow = (row: HolderHealthRow) => async () => {
    await new Promise<void>((resolve) => { setTimeout(resolve, 30); });
    return rowsOf(row);
  };
  assert.equal((await hold.read([coin("A")], slow(health("A", "1")), 1, 1, 5_000))?.get("A")?.top10, "1", "the first look has it");
  now += HOLDER_HEALTH_FRESH_MS;
  assert.equal((await hold.read([coin("A")], slow(health("A", "2")), 1, 1, 5_000))?.get("A")?.top10, "1", "the held row, without the longer wait");
  const both = await hold.read([coin("A"), coin("B")], slow(health("B", "3")), 1, 1, 5_000);
  assert.equal(both?.get("B")?.top10, "3", "one coin with nothing held is enough to wait");
});

test("holder health: a page with nothing held takes the slot a read of other coins frees", async () => {
  const hold = createHolderHealthHold({ maxReads: 1 });
  const others = lateRead();
  const first = hold.read([coin("B")], others.read, 0, 1);
  const page = hold.read([coin("A")], answer(health("A", "1")), 1, 1, 5_000);
  await first;
  others.land(rowsOf(health("B", "2")));
  assert.equal((await page)?.get("A")?.top10, "1");
});
