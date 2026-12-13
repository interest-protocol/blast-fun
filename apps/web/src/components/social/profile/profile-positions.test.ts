import assert from "node:assert/strict";
import test from "node:test";

import type { PortfolioCoin, SocialPortfolio } from "@blast/core/modules/social/contracts/portfolio.ts";

import { positionProfit, profitChange } from "#web/components/blast-ui/blocks/figure/profit.ts";
import { positionsCsv, positionsCsvName } from "./profile-csv";
import {
  columnCount,
  portfolioPositions,
  positionColumns,
  positionRows,
  samePositionColumns,
  settledPositionColumns,
} from "./profile-positions";

const COIN = "0xabc0000000000000000000000000000000000000000000000000000000000001::fluff::FLUFF";

function coin(over: Partial<PortfolioCoin> = {}): PortfolioCoin {
  return {
    coin_type: COIN,
    symbol: "FLUFF",
    name: "Fluff",
    decimals: 9,
    icon_url: null,
    balance: "1000000000",
    value_usd: "120.00",
    basis_usd: "100.00",
    basis_complete: true,
    pnl_usd: "20.00",
    pnl_multiple: "1.2000",
    ...over,
  } as PortfolioCoin;
}

function portfolio(coins: readonly PortfolioCoin[] | null): SocialPortfolio {
  return {
    balances: null,
    positions: [],
    coins,
    vesting: null,
    totals: null,
    trend: null,
    wallet_sync: { status: "ready", checkpoint: "1", as_of_ms: 1 },
    commitments: null,
    prices_as_of_ms: null,
    unavailable: [],
  } as unknown as SocialPortfolio;
}

test("a position carries its value, cost and profit", () => {
  const [row] = positionRows([coin()]);
  assert.equal(row?.symbol, "FLUFF");
  assert.equal(row?.value, "$120");
  assert.equal(row?.cost, "$100");
  assert.deepEqual(row?.profit, { text: "+20%", direction: "up" });
  // Shortened nowhere: the full coin type is what the copy control hands over.
  assert.equal(row?.coinType, COIN);
});

test("a loss renders in full and in red, with nothing softened", () => {
  const [row] = positionRows([coin({ value_usd: "12.00", basis_usd: "100.00", pnl_usd: "-88.00", pnl_multiple: "0.1200" })]);
  assert.deepEqual(row?.profit, { text: "−88%", direction: "down" });
  assert.equal(row?.value, "$12");
  assert.equal(row?.cost, "$100");
});

test("a win past ten times reads as the multiple, unsigned", () => {
  assert.deepEqual(positionProfit("42.0000", null, null), { text: "42×", direction: "up" });
  // Just under ten times is still a percentage.
  assert.deepEqual(positionProfit("9.5000", null, null), { text: "+850%", direction: "up" });
});

test("a move too small to read either way is flat", () => {
  assert.deepEqual(positionProfit("1.0000", null, null), { text: "0%", direction: "flat" });
  assert.deepEqual(positionProfit("1.0004", null, null), { text: "0%", direction: "flat" });
});

test("an incomplete basis answers no cost and no profit, never a guess", () => {
  const [row] = positionRows([coin({ basis_complete: false, basis_usd: "40.00", pnl_usd: null, pnl_multiple: null })]);
  assert.equal(row?.cost, null);
  assert.equal(row?.profit, null);
  // The value still shows: it needs no basis.
  assert.equal(row?.value, "$120");
});

test("a profit is never invented by dividing by a basis of zero", () => {
  assert.equal(profitChange(null, "10.00", "0.00"), null);
  assert.equal(profitChange(null, "10.00", null), null);
  assert.equal(positionProfit(null, "10.00", "0.00"), null);
});

test("a holding worth less than a cent reads as such, not as zero", () => {
  const [row] = positionRows([coin({ value_usd: "0.00", value_usd_exact: "0.004" })]);
  assert.equal(row?.value, "<$0.01");
});

test("atoms without decimals are no quantity, and the cell stays empty", () => {
  const [row] = positionRows([coin({ decimals: null })]);
  assert.equal(row?.quantity, null);
  // Its value came from the server and is unaffected.
  assert.equal(row?.value, "$120");
});

test("a column no row can answer is not drawn; one row missing it keeps it", () => {
  const none = positionColumns(positionRows([coin({ basis_complete: false, basis_usd: null, pnl_usd: null, pnl_multiple: null })]));
  assert.equal(none.cost, false);
  assert.equal(none.profit, false);
  assert.equal(none.value, true);

  const mixed = positionColumns(positionRows([
    coin(),
    coin({ coin_type: `${COIN}2`, basis_complete: false, basis_usd: null, pnl_usd: null, pnl_multiple: null }),
  ]));
  assert.equal(mixed.cost, true, "one answered row keeps the column for the rest");
  assert.equal(mixed.profit, true);
});

test("the column set widens and never narrows under a reader", () => {
  const settled = { quantity: true, value: true, cost: true, profit: true };
  const answered = { quantity: true, value: true, cost: false, profit: false };
  assert.deepEqual(settledPositionColumns(settled, answered), settled, "a read that stops answering takes nothing away");
  assert.deepEqual(
    settledPositionColumns({ quantity: true, value: true, cost: false, profit: false }, { quantity: true, value: true, cost: true, profit: false }),
    { quantity: true, value: true, cost: true, profit: false },
    "a read that answers more widens the set",
  );
});

test("two sets are the same only when they name the same columns", () => {
  const set = { quantity: true, value: true, cost: false, profit: false };
  assert.equal(samePositionColumns(set, { ...set }), true);
  assert.equal(samePositionColumns(set, { ...set, cost: true }), false);
});

test("the column count includes the coin column the table always draws", () => {
  assert.equal(columnCount({ quantity: false, value: false, cost: false, profit: false }), 1);
  assert.equal(columnCount({ quantity: true, value: true, cost: true, profit: true }), 5);
});

test("an unavailable coins part is not an empty wallet", () => {
  assert.equal(portfolioPositions(portfolio(null)), null, "null coins means the read could not answer");
  assert.deepEqual(portfolioPositions(portfolio([])), [], "an answered read with no coins is an empty wallet");
});

test("a zero balance is not a position", () => {
  const rows = portfolioPositions(portfolio([coin(), coin({ coin_type: `${COIN}2`, balance: "0" })]));
  assert.equal(rows?.length, 1);
});

test("the CSV exports the read's own figures, every field quoted", () => {
  const csv = positionsCsv(portfolio([coin()]));
  assert.ok(csv);
  const [header, first] = csv.split("\r\n");
  assert.equal(header, '"coin_type","symbol","name","balance_atoms","decimals","value_usd","basis_usd","basis_complete","pnl_usd","pnl_multiple"');
  // Atoms and unrounded dollars, not "$120" and not "1.0".
  assert.equal(first, `"${COIN}","FLUFF","Fluff","1000000000","9","120.00","100.00","true","20.00","1.2000"`);
  assert.ok(csv.endsWith("\r\n"), "the last row ends as a row");
});

test("the CSV leaves an unknown figure empty rather than writing a zero to be summed", () => {
  const csv = positionsCsv(portfolio([coin({ value_usd: null, basis_usd: null, basis_complete: false, pnl_usd: null, pnl_multiple: null })]));
  const first = csv?.split("\r\n")[1];
  assert.ok(first?.includes('"1000000000","9","","","false","",""'), first);
});

test("the CSV quotes a name carrying a comma, a quote or a newline", () => {
  const csv = positionsCsv(portfolio([coin({ name: 'Fluff, "the" best\ncoin' })]));
  assert.ok(csv?.includes('"Fluff, ""the"" best\ncoin"'));
});

test("no coins to export is no file, rather than one that reads as an empty wallet", () => {
  assert.equal(positionsCsv(portfolio(null)), null);
});

test("the export names whose it is and the day it was taken", () => {
  assert.equal(positionsCsvName("jose", Date.UTC(2026, 11, 13, 9, 30)), "blast-positions-jose-2026-12-13.csv");
});
