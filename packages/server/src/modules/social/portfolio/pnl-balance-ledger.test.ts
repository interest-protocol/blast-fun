import assert from "node:assert/strict";
import test from "node:test";

import { mergePnlBalances, type PnlActivity, type PnlBalanceChange } from "@blast/server/modules/social/portfolio/pnl-balance-ledger.ts";

const COIN = `0x${"c".repeat(64)}`;
const ME = `0x${"1".repeat(64)}`;

function row(kind: PnlActivity["kind"], checkpoint: string, coin: bigint, extra: Partial<PnlActivity> = {}): PnlActivity {
  return {
    kind, asset_id: COIN, presale_id: kind === "presale_claim" ? COIN : null, actor: ME, quote_amount: "100",
    quote_refund: null, coin_amount: coin.toString(), usd_value: "1.00", checkpoint, timestamp_ms: checkpoint, tx_slot: "0", ...extra,
  };
}

function change(checkpoint: string, received: bigint, sent: bigint, ambiguous = true): PnlBalanceChange {
  return { asset_id: COIN, checkpoint, timestamp_ms: checkpoint, tx_slot: "0", received: received.toString(), sent: sent.toString(), counterparty: null, custody_ambiguous: ambiguous };
}

const claim = row("presale_claim", "10", 1_000n);
const claimed = change("10", 1_000n, 0n, false);
const kinds = (rows: readonly { kind: string }[]) => rows.map((entry) => entry.kind);

test("an ambiguous routed buy that moved exactly its own rows keeps the cost of what was held before it", () => {
  const buy = row("trade_buy", "20", 500n, { usd_value: null });
  assert.deepEqual(kinds(mergePnlBalances([claim, buy], [claimed, change("20", 500n, 0n)], new Set(), new Set([ME]))),
    ["presale_claim", "trade_buy"]);
});

test("an exact ambiguous sell keeps the basis and leaves its own realised cost unknown", () => {
  const sell = row("trade_sell", "20", 400n);
  const rows = mergePnlBalances([claim, sell], [claimed, change("20", 0n, 400n)], new Set(), new Set([ME]));
  assert.deepEqual(kinds(rows), ["presale_claim", "trade_sell"]);
  assert.equal(rows[1]?.pnl_cost_unknown, true);
});

test("several rows in one ambiguous transaction that add up exactly keep the basis", () => {
  const buy = row("trade_buy", "20", 300n), sell = row("trade_sell", "20", 100n);
  assert.deepEqual(kinds(mergePnlBalances([claim, buy, sell], [claimed, change("20", 300n, 100n)], new Set(), new Set([ME]))),
    ["presale_claim", "trade_buy", "trade_sell"]);
});

test("an ambiguous move still resets when a row is incomplete or the rows do not account for it", () => {
  const incomplete = row("trade_buy", "20", 500n, { accounting_complete: false });
  assert.deepEqual(kinds(mergePnlBalances([claim, incomplete], [claimed, change("20", 500n, 0n)], new Set(), new Set([ME]))),
    ["presale_claim", "trade_buy", "pnl_unordered_balance"]);
  const short = row("trade_buy", "20", 500n);
  assert.deepEqual(kinds(mergePnlBalances([claim, short], [claimed, change("20", 900n, 0n)], new Set(), new Set([ME]))),
    ["presale_claim", "trade_buy", "pnl_unordered_balance"]);
  assert.deepEqual(kinds(mergePnlBalances([claim], [claimed, change("20", 900n, 0n)], new Set(), new Set([ME]))),
    ["presale_claim", "pnl_unordered_balance"]);
});

const signed = { signed_trade: true };
const merged = (rows: readonly PnlActivity[], moved: PnlBalanceChange) =>
  mergePnlBalances([claim, ...rows], [claimed, moved], new Set(), new Set([ME])).slice(1);

test("a swap the wallet signed counts at its own price whatever route it took", () => {
  const buy = row("trade_buy", "20", 500n, signed), sell = row("trade_sell", "20", 400n, signed);
  assert.deepEqual(merged([buy], change("20", 700n, 200n)).map((entry) => [entry.kind, entry.usd_value]), [["trade_buy", "1.00"]],
    "coins that came and went inside the transaction are not a transfer");
  assert.equal(merged([sell], change("20", 0n, 400n))[0]?.pnl_cost_unknown, undefined);

  const unresolved = row("trade_unresolved", "20", 0n, { coin_amount: null, usd_value: null, accounting_complete: false });
  assert.deepEqual(kinds(merged([buy, unresolved], change("20", 500n, 0n))), ["trade_buy"], "a route over two pools");
  assert.deepEqual(kinds(merged([unresolved], change("20", 0n, 0n))), [], "a route that only passed through the coin");
  assert.deepEqual(kinds(merged([unresolved], change("20", 500n, 0n))), ["trade_unresolved", "pnl_unordered_balance"]);

  const arbitrage = [row("trade_sell", "20", 300n, signed), row("trade_buy", "20", 300n, { ...signed, accounting_complete: false })];
  assert.deepEqual(merged(arbitrage, change("20", 300n, 300n)).map((entry) => [entry.kind, entry.accounting_complete]),
    [["trade_buy", true], ["trade_sell", true]]);
});

test("what a signed swap leaves unexplained is the route's fee or a transfer", () => {
  const buy = row("trade_buy", "20", 1_000n, signed), sell = row("trade_sell", "20", 800n, signed);
  const amounts = (rows: readonly { kind: string; coin_amount: string | null }[]) => rows.map((entry) => [entry.kind, entry.coin_amount]);
  assert.deepEqual(amounts(merged([buy], change("20", 997n, 0n))), [["trade_buy", "997"]], "the fee is part of the price");
  assert.deepEqual(amounts(merged([sell], change("20", 0n, 804n))), [["trade_sell", "804"]]);
  assert.deepEqual(amounts(merged([buy], change("20", 250n, 0n))), [["trade_buy", "1000"], ["pnl_transfer_out", "750"]]);
  assert.deepEqual(amounts(merged([buy], change("20", 1_500n, 0n))), [["trade_buy", "1000"], ["pnl_transfer_in", "500"]],
    "coins the swap did not pay for still have no cost");
});

test("a swap someone else signed, or one that moved none of the wallet's coins, keeps the evidence-only rule", () => {
  const delivery = row("trade_buy", "20", 500n);
  assert.deepEqual(kinds(merged([delivery, row("trade_buy", "20", 100n, signed)], change("20", 500n, 0n))), ["trade_buy", "trade_buy", "pnl_unordered_balance"]);
  assert.deepEqual(kinds(merged([row("trade_buy", "20", 500n, signed)], change("20", 0n, 0n))), ["trade_buy", "pnl_unordered_balance"]);
});
