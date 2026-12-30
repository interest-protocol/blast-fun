import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

const dom = installTestDom();
const { act, memo } = await import("react");
const { createRoot } = await import("react-dom/client");
const { CompactTradeList } = await import("./CompactTradeList");
const { TradeRow } = await import("./TradeRow.tsx");
type TradeRowState = import("./TradeRow.tsx").TradeRowState;

const NOW = 1_790_000_000_000;

test("each second redraws only the trade ages, never the rows", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "Date"], now: NOW });
  const rows = [{ position: "2", at: NOW - 5_000 }, { position: "1", at: NOW - 65_000 }];
  let rowRenders = 0;
  const Row = memo(function Row({ position, at, ...state }: TradeRowState & Readonly<{ position: string; at: number }>) {
    rowRenders += 1;
    return <TradeRow {...state} position={position} side="buy" value="$10" usd="10" at={null} did={null}
      coins={{ atoms: "10", decimals: 0, symbol: "PICO" }} paid={null} profile={null} wallet={null} timestampMs={at} digest={null} explorer={null} />;
  });
  const visibility = { rows, inspection: null, onlySmall: false, hideSmallTrades: false, showSmall() {}, allows: () => true };
  const container = dom.document.createElement("div");
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); });
  await act(async () => root.render(
    <CompactTradeList visibility={visibility} side={() => "buy"} usd={() => "10"} sample={rows.map(() => "10")} columns={{ worth: "MC", symbol: "PICO" }}>
      {(row, state) => <Row key={row.position} {...row} {...state} />}
    </CompactTradeList>,
  ));
  const ages = () => [...container.querySelectorAll("li time")].map((time) => time.textContent);
  assert.deepEqual(ages(), ["5s", "1m"]);
  const drawn = rowRenders;

  await act(async () => { t.mock.timers.tick(1_000); });
  assert.deepEqual(ages(), ["6s", "1m"]);
  await act(async () => { t.mock.timers.tick(55_000); });
  assert.deepEqual(ages(), ["1m", "2m"]);
  assert.equal(rowRenders, drawn, "a tick must not redraw a row");
});
