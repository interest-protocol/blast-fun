import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { BuyerMetric, BuyerShare } from "./BuyerMetric.tsx";

const through_ms = Date.UTC(2026, 11, 13, 12);
const buyers = { since_ms: Date.UTC(2026, 11, 13), wallets: 10, new_to_blast: 3 };
const share = (buyers_today: typeof buyers | null) => renderToStaticMarkup(<BuyerShare data={{ through_ms, buyers_today, public_traders: null }} />);

test("New to Blast says a share, a zero and a day without buyers, each as what it is", () => {
  assert.match(share(buyers), /30%/);
  assert.match(share({ ...buyers, new_to_blast: 0 }), />0%/);
  assert.match(share(null), /Unavailable/);
  assert.match(share({ ...buyers, wallets: 0, new_to_blast: 0 }), /No buyers today/);
});

test("New to Blast holds its place while it reads, and draws no row once it answers without a figure", () => {
  assert.equal(renderToStaticMarkup(<BuyerMetric data={null} settled />), "");
  assert.match(renderToStaticMarkup(<BuyerMetric data={null} />), /New to Blast.*Loading/);
});
