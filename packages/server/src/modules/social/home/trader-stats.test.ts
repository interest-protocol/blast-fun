import assert from "node:assert/strict";
import test from "node:test";

import { setTimeout as sleep } from "node:timers/promises";

import { createHolderHealthHold, holderHealthWithin, sidesNetUsd, traderStatsOf, type HolderHealthRow } from "./trader-stats.ts";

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
const health = (coin_type: string, top10: string): HolderHealthRow => ({ coin_type, top10, launcher: null, dev_balance: null, dev_sold: false });
const rowsOf = (...rows: HolderHealthRow[]) => new Map(rows.map((row) => [row.coin_type, row]));

test("holder health past its budget: held coins keep their last good rows, the late read refills them, a cold coin goes without", async () => {
  const hold = createHolderHealthHold();
  const fast = await holderHealthWithin(hold, [coin("A"), coin("B")], async () => rowsOf(health("A", "1"), health("B", "2")), 50);
  assert.deepEqual([...fast!.keys()], ["A", "B"]);

  let reads = 0;
  const late = async () => {
    reads += 1;
    await sleep(60);
    return rowsOf(health("A", "10"), health("B", "20"), health("C", "30"));
  };
  const coins = [coin("C"), coin("B"), coin("A")];
  const [missed, joined] = await Promise.all([holderHealthWithin(hold, coins, late, 10), holderHealthWithin(hold, coins, late, 10)]);
  assert.equal(reads, 1, "one read per coin set while it runs");
  assert.deepEqual(missed, rowsOf(health("B", "2"), health("A", "1")), "the held rows; C was never read, so it has none");
  assert.deepEqual(joined, missed);

  await sleep(80);
  assert.deepEqual([hold.rows.get("A")?.top10, hold.rows.get("C")?.top10], ["10", "30"], "the late read filled the hold for the next page");
});

test("holder health past its budget with nothing held: the page goes without, as before", async () => {
  const slow = async () => { await sleep(40); return rowsOf(health("A", "1")); };
  assert.equal(await holderHealthWithin(createHolderHealthHold(), [coin("A")], slow, 5), null);
  assert.equal(await holderHealthWithin(undefined, [coin("A")], slow, 5), null, "without a hold too");
  let now = 1_800_000_000_000;
  const hold = createHolderHealthHold(() => now);
  await holderHealthWithin(hold, [coin("A")], async () => rowsOf(health("A", "1")), 50);
  now += 60_001;
  assert.equal(await holderHealthWithin(hold, [coin("A")], slow, 5), null, "a row past the hold's minute is gone");
});
