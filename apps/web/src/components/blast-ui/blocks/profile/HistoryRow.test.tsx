import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { HistoryEvent } from "@blast/core/web/contracts/account-history.ts";

import { historyFigures } from "./history-figures.ts";
import { HistoryRow } from "./HistoryRow.tsx";

const trade = {
  id: "1", digest: "9mRqxKcV3eXyBPsGvN4kU7Lq2DtWfAhZoJ8cY5nT1aE", kind: "trade_buy", venue: "Curve", wallet: "0x" + "a".repeat(64), timestamp_ms: "1789448400000",
  coin_type: "0x2::kite::KITE", symbol: "KITE", decimals: 6, coin_atoms: "20000000", quote_type: "0x3::usdc::USDC",
  quote_atoms: "9500000", quote_decimals: 6, quote_symbol: "USDC", refund_atoms: null, usd_value: "9.50",
} as const satisfies HistoryEvent;

test("a transaction leads with dollars, then its coins; what was paid stands in when there are none", () => {
  assert.deepEqual(historyFigures(trade), { value: "$9.50", under: "20" });
  assert.deepEqual(historyFigures({ ...trade, usd_value: null }), { value: "20 KITE", under: null });
  assert.deepEqual(historyFigures({ ...trade, kind: "transfer_in" }), { value: "20 KITE", under: null }, "a transfer is not a trade: no dollars");
  assert.deepEqual(historyFigures({ ...trade, kind: "presale_claim", refund_atoms: "4000000" }), { value: "20 KITE", under: "Refund 4 USDC" });
  const commit = { ...trade, kind: "presale_commit", coin_atoms: "0", usd_value: null } as const;
  assert.deepEqual(historyFigures(commit), { value: "9.5 USDC", under: null });
  assert.deepEqual(historyFigures({ ...commit, quote_type: null, quote_symbol: null }), { value: "9.5 quote", under: null });
});

test("the row copies its coin, opens it, says when and with whom, and links the transaction on its own", () => {
  const html = renderToStaticMarkup(<HistoryRow event={{ ...trade, kind: "transfer_in", counterparty: trade.wallet }} nowMs={Number(trade.timestamp_ms) + 19 * 3_600_000} />);
  assert.match(html, /aria-label="Copy [^"]*KITE[^"]*"/);
  assert.match(html, /href="\/coin\//);
  assert.match(html, />Received<\/b> · <time[^>]*>19h ago<\/time>/);
  assert.match(html, / · 0xaa…aaa</);
  assert.match(html, /<a [^>]*aria-label="View the KITE transaction/);
});
