import assert from "node:assert/strict";
import { test } from "node:test";

import { holderLine } from "#web/components/blast-ui/blocks/coin/holder-line.ts";

// 1,000,000 coins in circulation, 6 decimals; the holder has 10,000 of them (1%).
const SUPPLY = 1_000_000_000_000n;
const HELD = { basis_usd: "120.00", basis_usd_exact: "120", tracked_balance: "10000000000" } as const;

test("a holder reads the market cap they bought in at and the P&L at today's", () => {
  // Paid $120 for 1% of the supply: in at $12K. At $84K the 1% is worth $840.
  assert.deepEqual(holderLine(HELD, SUPPLY, "84000"), { value: "$840", basis: "$120", entry: "$12K", pnl: "+$720", percent: "+600%", tone: "up" });
  assert.deepEqual(holderLine(HELD, SUPPLY, "6000"), { value: "$60", basis: "$120", entry: "$12K", pnl: "−$60", percent: "−50.0%", tone: "down" });
  assert.equal(holderLine(HELD, SUPPLY, "12000")?.tone, "flat");
  assert.deepEqual(holderLine(HELD, SUPPLY, "12000.4"), { value: "$120", basis: "$120", entry: "$12K", pnl: "+<$0.01", percent: "+<0.1%", tone: "up" });
  assert.deepEqual(holderLine(HELD, SUPPLY, "11999.6"), { value: "$120", basis: "$120", entry: "$12K", pnl: "−<$0.01", percent: "−<0.1%", tone: "down" });
  assert.deepEqual(holderLine(HELD, SUPPLY, "12000.5"), { value: "$120.01", basis: "$120", entry: "$12K", pnl: "+$0.01", percent: "+<0.1%", tone: "up" });
});

test("coins somebody sent add to the value alone: the entry and the P&L stay the bought coins'", () => {
  const bought = holderLine(HELD, SUPPLY, "84000");
  assert.deepEqual(holderLine({ ...HELD, received_atoms: "5000000000" }, SUPPLY, "84000"), { ...bought, value: "$1.3K" });
  assert.deepEqual(holderLine({ basis_usd: "0.00", basis_usd_exact: "0", tracked_balance: "0", received_atoms: "5000000000" }, SUPPLY, "84000"), { value: "$420", basis: null });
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
  assert.deepEqual(holderLine({ ...HELD, basis_usd: null, basis_usd_exact: undefined }, SUPPLY, "84000"), { value: "$840", basis: null });
});

test("a small position uses the same unrounded cost for dollars and percent", () => {
  // $0.17357 paid, $0.17517 now: +0.9%, where the cents' $0.17 would read +3%.
  const small = { basis_usd: "0.17", basis_usd_exact: "0.17357", tracked_balance: "10000000000" };
  assert.deepEqual(holderLine(small, SUPPLY, "17.517"), { value: "$0.1752", basis: "$0.1736", entry: "$17.36", pnl: "+<$0.01", percent: "+0.9%", tone: "up" });
  // Until the read carries that cost: no percent, rather than a wrong one.
  const cents = holderLine({ ...small, basis_usd_exact: undefined }, SUPPLY, "17.517");
  assert.deepEqual([cents?.pnl, cents?.percent, cents?.tone], ["+$0.01", null, "up"]);
  // A move inside the cents' rounding proves no direction either: flat, and still no percent.
  const still = holderLine({ ...small, basis_usd_exact: undefined }, SUPPLY, "17.2");
  assert.deepEqual([still?.pnl, still?.percent, still?.tone], ["$0", null, "flat"]);
  // A cost under half a cent is still a cost.
  const tiny = holderLine({ ...small, basis_usd: "0.00", basis_usd_exact: "0.0012" }, SUPPLY, "0.24");
  assert.deepEqual([tiny?.basis, tiny?.pnl, tiny?.percent], ["<$0.01", "+<$0.01", "+100%"]);
});

test("a known cost of $0.00 is shown as under a cent, never as unknown, and no gain is measured from it", () => {
  const known = { value: "<$0.01", basis: "<$0.01", entry: "—", pnl: "—", percent: null, tone: "flat" };
  const tiny = { basis_usd: "0.00", tracked_balance: "10000000000" };
  assert.deepEqual(holderLine(tiny, SUPPLY, "0.24"), known, "a read without the exact cost");
  assert.deepEqual(holderLine({ ...tiny, basis_usd_exact: "0" }, SUPPLY, "0.24"), known, "nothing paid");
  assert.equal(holderLine({ ...tiny, basis_usd_exact: "0" }, SUPPLY, "84000")?.pnl, "—", "a free coin worth something");
});

test("X69: a cost of $0.0042 rounded to $0.00 still has its cost, entry, gain and percent", () => {
  // 510.86 X69 worth $0.0124, up 2.9377 times on what was paid.
  const x69 = { basis_usd: "0.00", basis_usd_exact: "0.004221", tracked_balance: "510857925753" };
  const supply = 10n ** 18n;
  assert.deepEqual(holderLine(x69, supply, "24273"), { value: "$0.0124", basis: "<$0.01", entry: "$8.3K", pnl: "+$0.01", percent: "+193%", tone: "up" });
  // Until the read carries the exact cost, the cost is still known to be under a cent.
  assert.deepEqual(holderLine({ ...x69, basis_usd_exact: undefined }, supply, "24273"),
    { value: "$0.0124", basis: "<$0.01", entry: "—", pnl: "—", percent: null, tone: "flat" });
});

test("cent rounding cannot distort gains, break-even or losses", () => {
  const small = { ...HELD, basis_usd: "0.02", basis_usd_exact: "0.016" };
  assert.deepEqual(holderLine(small, SUPPLY, "3.4"), {
    value: "$0.034", basis: "$0.016", entry: "$1.60", pnl: "+$0.018", percent: "+112%", tone: "up",
  });
  assert.deepEqual(holderLine(small, SUPPLY, "1.6"), {
    value: "$0.016", basis: "$0.016", entry: "$1.60", pnl: "$0", percent: "0.0%", tone: "flat",
  });
  const loss = holderLine({ ...small, basis_usd_exact: "0.024" }, SUPPLY, "1.1");
  assert.deepEqual([loss?.basis, loss?.pnl, loss?.percent], ["$0.024", "−$0.013", "−54.1%"]);
  assert.deepEqual(holderLine({ ...small, basis_usd: null }, SUPPLY, "3.4"), { value: "$0.034", basis: null });
});
