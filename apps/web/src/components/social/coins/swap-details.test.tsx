import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

import { SwapDetails } from "./SwapForm.tsx";

test("a detail row not known yet is a same-size placeholder, never its sizing words", () => {
  const html = renderToStaticMarkup(<SwapDetails id="d" open onDetail={() => undefined} rate={null} rateState="live" showRate={false} rows={[
    { label: "Network fee", value: "Paid by Blast", tone: null, numeric: false, placeholder: true },
    { label: "Route", value: "SUI → USDC · Sui pools", tone: null, numeric: false },
  ]} />);
  assert.match(html, /<dt>Network fee<\/dt><dd><span aria-hidden="true" class="[^"]*\btext\b[^"]*">Paid by Blast<\/span><\/dd>/);
  assert.match(html, /<dt>Route<\/dt><dd>SUI → USDC · Sui pools<\/dd>/);
});
