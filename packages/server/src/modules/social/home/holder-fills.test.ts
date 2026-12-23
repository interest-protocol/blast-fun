import assert from "node:assert/strict";
import test from "node:test";

import { settledFills, type HolderFill } from "./holder-fills.ts";

const fill = (kind: HolderFill["kind"], coin_amount: string, extra: Partial<HolderFill> = {}): HolderFill => ({
  kind, asset_id: "coin", presale_id: null, actor: "0xa", quote_amount: "1", coin_amount, quote_refund: null, usd_value: "4",
  timestamp_ms: "1", checkpoint: "1", tx_slot: "0", route_fee: false, signed_from_balances: false, accounting_complete: true, ...extra,
});
const fee = (kind: HolderFill["kind"], extra: Partial<HolderFill> = {}) => fill(kind, "3", { usd_value: null, route_fee: true, accounting_complete: false, ...extra });
const amounts = (fills: readonly HolderFill[]) => settledFills(fills).map((row) => [row.kind, row.coin_amount]);

test("a route's fee leaves the ledger, and its swap moves what the wallet's balance did", () => {
  assert.deepEqual(amounts([fill("trade_buy", "1000"), fee("trade_sell")]), [["trade_buy", "997"]]);
  assert.deepEqual(amounts([fill("trade_sell", "1000"), fee("trade_sell")]), [["trade_sell", "1003"]]);
  assert.deepEqual(amounts([fill("trade_buy", "1000"), fee("trade_sell", { actor: "0xb" })]), [["trade_buy", "1000"]], "another wallet's fee is not this one's");
});

test("a swap read from balances counts when the wallet signed it alone in its transaction", () => {
  const signed = fill("trade_buy", "10", { signed_from_balances: true, accounting_complete: false });
  assert.equal(settledFills([signed])[0]!.accounting_complete, true);
  assert.equal(settledFills([{ ...signed, signed_from_balances: false }])[0]!.accounting_complete, false);
  const beside = settledFills([fill("trade_sell", "10"), signed]);
  assert.deepEqual(beside.map((row) => row.accounting_complete), [true, false], "two swaps of one transaction have no certain order");
});
