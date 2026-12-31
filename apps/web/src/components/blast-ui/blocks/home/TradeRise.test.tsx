import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

import { TradeRise } from "./TradeRise.tsx";

const words = (pop: Parameters<typeof TradeRise>[0]["pop"]) => renderToStaticMarkup(<TradeRise pop={pop} />).replace(/<[^>]+>/g, "");

test("a trade shows its size, or its side alone where the size is too long for the row", () => {
  assert.equal(words(null), "");
  assert.equal(words({ id: 1, side: "buy", usd: "64" }), "+$64");
  assert.equal(words({ id: 1, side: "buy", usd: "12.80" }), "+$12.80");
  assert.equal(words({ id: 1, side: "buy", usd: "195.20" }), "+$195");
  assert.equal(words({ id: 2, side: "sell", usd: null, quote: "2 SUI" }), "−2 SUI");
  assert.equal(words({ id: 3, side: "sell", usd: null, quote: "0.000000001 SUI" }), "Sell");
  assert.equal(words({ id: 4, side: "buy", usd: null, quote: "0.000000001 SUI" }), "Buy");
});
