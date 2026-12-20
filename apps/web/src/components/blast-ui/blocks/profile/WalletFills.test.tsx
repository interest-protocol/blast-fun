import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { WalletFills } from "./WalletFills.tsx";

const buy = {
  id: "1", kind: "trade_buy", digest: "A".repeat(44), timestamp_ms: "1767225600123",
  coin_type: "0x" + "1".repeat(64) + "::test::TEST", symbol: "TEST", coin_atoms: "16000000000000001", decimals: 9,
  quote_type: "0x2::sui::SUI", quote_symbol: "SUI", quote_decimals: 9, quote_atoms: "48589509",
  usd_value: "0.001", venue: null, settlement: "wallet",
} as const;

test("multiple fills sharing a receipt keep their sides, exact amounts and UTC timestamp", () => {
  const page = renderToStaticMarkup(<WalletFills trades={[buy, { ...buy, id: "2", kind: "trade_sell", settlement: "gross" }]} />);
  assert.equal(page.split("<details>").length, 3);
  assert.match(page, /2026-01-01 00:00:00.123 UTC/);
  assert.match(page, /16,000,000.000000001 TEST/);
  assert.match(page, /0.048589509 SUI/);
  assert.match(page, /&lt;\$0.01/);
  assert.match(page, /Bought/);
  assert.match(page, /Sold/);
  assert.match(page, /Gross trade amount/);
  assert.equal(page.match(/target="_blank"/g)?.length, 2);
});

test("unknown units and missing historical prices never render as zeros", () => {
  const fill = { ...buy, quote_decimals: null, usd_value: null, timestamp_ms: "9".repeat(30) };
  const page = renderToStaticMarkup(<WalletFills trades={[fill]} />);
  assert.match(page, /48,589,509 atoms/);
  assert.match(page, /USD price unavailable/);
  assert.match(page, /Time unavailable/);
  assert.doesNotMatch(page, /\$0.00|NaN|Invalid Date/);
});
