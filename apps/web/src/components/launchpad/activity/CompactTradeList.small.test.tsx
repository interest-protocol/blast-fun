import assert from "node:assert/strict";
import test from "node:test";

import { compareExact, exactDecimal, type Exact } from "@blast/core/web/exact-amount.ts";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

const dom = installTestDom();
const { act, useState } = await import("react");
const { createRoot } = await import("react-dom/client");
const { CompactTradeList, CompactTradeRow, useTradeVisibility } = await import("./CompactTradeList");

type Row = Readonly<{ position: string; usd: string }>;

function Trades({ rows, availableRows }: Readonly<{ rows: readonly Row[]; availableRows?: readonly Row[] }>) {
  const filter = useState(true);
  const visibility = useTradeVisibility(rows, availableRows, (row: Row, floor: Exact) => compareExact(exactDecimal(row.usd)!, floor) < 0, filter);
  return <CompactTradeList visibility={visibility}>{(row, state) => (
    <CompactTradeRow key={row.position} side="buy" trader="trader" profile={null} timestampMs={0} tokens={row.usd} quote={null} digest={null} explorer={null} {...state} />
  )}</CompactTradeList>;
}

async function render(t: test.TestContext, rows: readonly Row[], availableRows?: readonly Row[]) {
  const container = dom.document.createElement("div");
  dom.document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  await act(async () => root.render(<Trades rows={rows} availableRows={availableRows} />));
  return container;
}

test("a coin whose recent trades are all under $1 says so and shows them in one tap", async (t) => {
  // Two $0.21 buys, as a quiet DEX coin trades.
  const container = await render(t, [{ position: "2", usd: "0.21" }, { position: "1", usd: "0.21" }]);
  assert.match(container.textContent ?? "", /These trades are all under \$1/);
  assert.doesNotMatch(container.textContent ?? "", /No trades match this filter/);
  const show = [...container.querySelectorAll("button")].find((button) => button.textContent === "Show small trades");
  assert.ok(show);
  await act(async () => show.click());
  assert.equal(container.querySelectorAll("li").length, 2);
  const filter = container.querySelector('button[role="switch"]');
  assert.equal(filter?.getAttribute("aria-checked"), "false");
  assert.equal(dom.document.activeElement, filter, "focus moves to the filter, not the page body");
});

test("tiny trades the list never shows leave the plain empty state, with nothing to show", async (t) => {
  const container = await render(t, [{ position: "1", usd: "0.000001" }]);
  assert.match(container.textContent ?? "", /No trades match this filter/);
  assert.equal([...container.querySelectorAll("button")].some((button) => button.textContent === "Show small trades"), false);
});

test("small trades further back in the read still count: the list offers them, not an empty filter", async (t) => {
  // The newest row is tiny (never shown); an older $0.21 buy sits in the rest of the read.
  const tiny = { position: "2", usd: "0.000001" };
  const container = await render(t, [tiny], [tiny, { position: "1", usd: "0.21" }]);
  assert.match(container.textContent ?? "", /These trades are all under \$1/);
  const show = [...container.querySelectorAll("button")].find((button) => button.textContent === "Show small trades");
  assert.ok(show);
  await act(async () => show.click());
  assert.equal(container.querySelectorAll("li").length, 1);
});
