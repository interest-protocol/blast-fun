import assert from "node:assert/strict";
import { test } from "node:test";

import { holderLine } from "#web/components/blast-ui/blocks/coin/holder-line.ts";

// 1,000,000 coins in circulation, 6 decimals; the holder has 10,000 of them (1%).
const SUPPLY = 1_000_000_000_000n;
const HELD = { basis_usd: "120.00", tracked_balance: "10000000000" } as const;

test("a holder reads the market cap they bought in at and the P&L at today's", () => {
  // Paid $120 for 1% of the supply: in at $12K. At $84K the 1% is worth $840.
  assert.deepEqual(holderLine(HELD, SUPPLY, "84000"), { value: "$840", basis: "$120", entry: "$12K", pnl: "+$720", percent: "+600%", tone: "up" });
  assert.deepEqual(holderLine(HELD, SUPPLY, "6000"), { value: "$60", basis: "$120", entry: "$12K", pnl: "−$60", percent: "−50%", tone: "down" });
  assert.equal(holderLine(HELD, SUPPLY, "12000")?.tone, "flat");
  // A move under half a cent reads as Home's P&L does: $0, flat. From half a cent it counts.
  assert.deepEqual(holderLine(HELD, SUPPLY, "12000.4"), { value: "$120", basis: "$120", entry: "$12K", pnl: "$0", percent: "0%", tone: "flat" });
  assert.deepEqual(holderLine(HELD, SUPPLY, "11999.6"), { value: "$120", basis: "$120", entry: "$12K", pnl: "$0", percent: "0%", tone: "flat" });
  assert.deepEqual(holderLine(HELD, SUPPLY, "12000.5"), { value: "$120.01", basis: "$120", entry: "$12K", pnl: "+$0.01", percent: "+<0.1%", tone: "up" });
});

test("a gain or loss keeps its sign and never rounds up to a milestone", () => {
  assert.equal(holderLine(HELD, SUPPLY, "11999.5")?.percent, "−<0.1%");
  assert.equal(holderLine(HELD, SUPPLY, "11988")?.percent, "−0.1%");
  assert.equal(holderLine(HELD, SUPPLY, "12048")?.percent, "+0.4%");
  assert.equal(holderLine(HELD, SUPPLY, "23999")?.percent, "+99.9%");
});

test("a non-holder, inconsistent supply or no market cap shows nothing", () => {
  assert.equal(holderLine(null, SUPPLY, "84000"), null);
  assert.equal(holderLine(HELD, 9999999999n, "84000"), null);
  assert.equal(holderLine({ ...HELD, tracked_balance: "0" }, SUPPLY, "84000"), null);
  assert.equal(holderLine(HELD, SUPPLY, null), null);
  assert.equal(holderLine(HELD, 0n, "84000"), null);
});

test("an unknown entry never turns market value into profit", () => {
  assert.deepEqual(holderLine({ ...HELD, basis_usd: null }, SUPPLY, "84000"), { value: "$840", basis: null });
});
