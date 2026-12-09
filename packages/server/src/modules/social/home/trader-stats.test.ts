import assert from "node:assert/strict";
import test from "node:test";

import { sidesNetUsd, traderStatsOf, type HolderHealthRow } from "./trader-stats.ts";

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
