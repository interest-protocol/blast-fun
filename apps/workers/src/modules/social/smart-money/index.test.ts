import assert from "node:assert/strict";
import test from "node:test";
import { projectTrades } from "./index.ts";

type Row = Parameters<typeof projectTrades>[0][number];
function row(kind: Row["kind"], amount: string | null, usd: string | null, fields: Partial<Row> = {}): Row {
  return {
    previous_change: null,
    balance_after: "0",
    inventory_covered: true,
    actor: "alice",
    asset_id: "coin",
    kind,
    accounting_complete: true,
    presale_id: null,
    coin_amount: amount,
    quote_amount: "100",
    quote_refund: null,
    usd_value: usd,
    checkpoint: "1",
    tx_slot: "1",
    event_slot: "2",
    part: "0",
    activity_id: "1:1:2:0",
    venue: "blast_curve",
    quote_type: "SUI",
    timestamp_ms: "10",
    digest: "tx",
    ...fields,
  };
}
const unit = 10n ** 18n;
test("partial sale after bonding keeps weighted cost, wallet isolation and exact atoms across pages", () => {
  const rows = [
    row("trade_buy", "10000000000000000000", "100"),
    row("trade_buy", "20000000000000000000", "350"),
    row("trade_sell", "10000000000000000000", "201", { venue: "cetus" }),
    row("trade_sell", "20000000000000000000", "249", { venue: "cetus" }),
    row("trade_sell", "1", "200", { actor: "bob" }),
  ];
  const first = projectTrades(rows.slice(0, 2), []);
  const next = projectTrades(rows.slice(2), first.positions);
  assert.deepEqual(next.positions, projectTrades(rows, []).positions);
  assert.equal(next.trades[0]!.cost, String(150n * unit));
  assert.equal(next.trades[0]!.profit, String(51n * unit));
  assert.equal(next.positions[0]!.realised, "0");
  assert.equal(next.positions[0]!.wins, 1);
  assert.equal(next.positions[1]!.realised, null);
});

test("commit, partial refund and claim carry basis through a worker restart", () => {
  const sale = { presale_id: "sale" };
  const page = projectTrades([row("presale_commit", "0", "50", sale)], []);
  const after = projectTrades(
    [
      row("presale_claim", "5", "0", { ...sale, quote_refund: "20" }),
      row("trade_sell", "5", "60", { ...sale, venue: "bluefin" }),
    ],
    page.positions,
  );
  assert.equal(after.trades.length, 1);
  assert.equal(after.trades[0]!.profit, String(20n * unit));
});

test("incomplete flows, opening balances and unpriced or oversized sales never create a winner", () => {
  for (const bad of [
    row("trade_buy", "1", null),
    row("pnl_opening_balance", "1", null),
    row("trade_unresolved", "0", null),
    row("trade_sell", "3", "100"),
    row("trade_buy", "1", "3", { accounting_complete: false }),
  ]) {
    const result = projectTrades([row("trade_buy", "2", "1"), bad, row("trade_sell", "1", "10")], []);
    assert.equal(result.positions[0]!.realised, null);
    assert.equal(result.positions[0]!.wins, 0);
  }
});

test("unpriced proceeds invalidate net profit while leaving the remaining cost basis intact", () => {
  const result = projectTrades(
    [row("trade_buy", "2", "6"), row("trade_sell", "1", null), row("trade_sell", "1", "5")],
    [],
  );
  assert.equal(result.positions[0]!.realised, null);
  assert.equal(result.trades[1]!.profit, null);
  assert.equal(result.trades[2]!.profit, String(2n * unit));
});

test("later trades can have verified sale costs even after an unknown lot closes", () => {
  const result = projectTrades(
    [
      row("trade_buy", "1", null),
      row("trade_sell", "1", "3"),
      row("trade_buy", "1", "4"),
      row("trade_sell", "1", "10"),
    ],
    [],
  );
  assert.equal(result.positions[0]!.realised, null);
  assert.equal(result.trades[1]!.profit, null);
  assert.equal(result.trades[3]!.profit, String(6n * unit));
});

test("checkpoint history catches offsetting transfers and unavailable inventory across restarts", () => {
  const opening = projectTrades([row("trade_buy", "10", "10", { balance_after: "10" })], []);
  for (const change of [{ previous_change: "3" }, { previous_change: "1", inventory_covered: false }]) {
    const sale = row("trade_sell", "10", "100", { checkpoint: "4", ...change });
    const result = projectTrades([sale], opening.positions);
    assert.equal(result.positions[0]!.reconciled, false);
  }
  const known = row("trade_sell", "10", "100", { checkpoint: "4", previous_change: "1" });
  assert.equal(projectTrades([known], opening.positions).positions[0]!.reconciled, true);
});

test("an incomplete exit keeps the net unknown but allows a later fresh lot to win", () => {
  const page = projectTrades(
    [row("trade_buy", "2", "6"), row("trade_sell", "2", "10", { accounting_complete: false })],
    [],
  );
  const result = projectTrades([row("trade_buy", "2", "3"), row("trade_sell", "2", "5")], page.positions);
  assert.equal(page.trades[1]!.profit, null);
  assert.equal(result.positions[0]!.realised, null);
  assert.equal(result.positions[0]!.wins, 1);
  assert.equal(result.trades[1]!.profit, String(2n * unit));
});

test("missing fill amounts never invent quantities or profits", () => {
  for (const kind of ["trade_buy", "trade_sell"] as const) {
    const page = projectTrades([row(kind, null, "5")], []);
    assert.equal(page.positions[0]!.realised, null);
    assert.equal(page.trades[0]!.coin_amount, null);
    assert.equal(page.trades[0]!.profit, null);
    assert.equal(page.trades[0]!.cost, null);
  }
});
