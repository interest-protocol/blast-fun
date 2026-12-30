import assert from "node:assert/strict";
import test from "node:test";

import { compareExact, exactDecimal, type Exact } from "@blast/core/web/exact-amount.ts";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

const dom = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { CompactTradeList, useTradeVisibility } = await import("./CompactTradeList");
const { TradeInspection } = await import("./TradeInspection.tsx");
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");

type Row = Readonly<{ position: string; usd: string }>;

function Trades({ rows, availableRows }: Readonly<{ rows: readonly Row[]; availableRows?: readonly Row[] }>) {
  const visibility = useTradeVisibility(rows, availableRows, (row: Row, floor: Exact) => compareExact(exactDecimal(row.usd)!, floor) < 0);
  return <CompactTradeList visibility={visibility} side={() => "buy"} usd={row => row.usd} sample={rows.map(row => row.usd)} columns={{ worth: "MC", symbol: null }}>
    {row => <li key={row.position}>{row.usd}</li>}
  </CompactTradeList>;
}

async function render(t: test.TestContext, rows: readonly Row[], availableRows?: readonly Row[]) {
  const container = dom.document.createElement("div");
  container.setAttribute("data-activity-panel", "trades");
  container.tabIndex = 0;
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 404 }));
  const client = createTestQueryClient();
  dom.document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); container.remove(); });
  await act(async () => root.render(withQueryClient(client, <TradeInspection coin={null} dev={null}><Trades rows={rows} availableRows={availableRows} /></TradeInspection>)));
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
  assert.equal(dom.document.activeElement, container, "focus stays in the list, not the page body");
});

test("tiny trades the list never shows leave the plain empty state, with nothing to show", async (t) => {
  const container = await render(t, [{ position: "1", usd: "0.000001" }]);
  assert.match(container.textContent ?? "", /No trades to show yet/);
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
