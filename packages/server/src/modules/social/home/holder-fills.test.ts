import assert from "node:assert/strict";
import test from "node:test";

import { settledFills, type HolderFill } from "./holder-fills.ts";

const fill = (kind: HolderFill["kind"], coin_amount: string, extra: Partial<HolderFill> = {}): HolderFill => ({
  kind, asset_id: "coin", presale_id: null, actor: "0xa", quote_amount: "1", coin_amount, quote_refund: null, usd_value: "4",
  timestamp_ms: "1", checkpoint: "1", tx_slot: "0", route_fee: false, signed_trade: true, accounting_complete: true, ...extra,
});
const fee = (kind: HolderFill["kind"], extra: Partial<HolderFill> = {}) => fill(kind, "3", { usd_value: null, route_fee: true, accounting_complete: false, ...extra });
const amounts = (fills: readonly HolderFill[]) => settledFills(fills).map((row) => [row.kind, row.coin_amount]);

test("a route's fee leaves the ledger, and its swap moves what the wallet's balance did", () => {
  assert.deepEqual(amounts([fill("trade_buy", "1000"), fee("trade_sell")]), [["trade_buy", "997"]]);
  assert.deepEqual(amounts([fill("trade_sell", "1000"), fee("trade_sell")]), [["trade_sell", "1003"]]);
  assert.deepEqual(amounts([fill("trade_buy", "1000"), fee("trade_sell", { actor: "0xb" })]), [["trade_buy", "1000"], ["trade_sell", "3"]], "another wallet's fee is not this one's");
  assert.deepEqual(amounts([fill("trade_buy", "1000", { signed_trade: false }), fee("trade_sell")]), [["trade_buy", "1000"], ["trade_sell", "3"]], "nor is it settled for a swap somebody else signed");
  assert.deepEqual(amounts([fill("trade_buy", "1000"), fill("trade_buy", "500"), fee("trade_sell")]).length, 3, "or for one of two swaps");
});

test("a swap read from balances counts when the wallet signed it alone in its transaction", () => {
  const signed = fill("trade_buy", "10", { accounting_complete: false });
  const complete = (fills: readonly HolderFill[]) => settledFills(fills).map((row) => row.accounting_complete);
  assert.deepEqual(complete([signed]), [true]);
  assert.deepEqual(complete([{ ...signed, signed_trade: false }]), [false]);
  assert.deepEqual(complete([fill("trade_sell", "10"), signed]), [true, false], "two swaps of one transaction have no certain order");
});
